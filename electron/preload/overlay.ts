/// <reference lib="dom" />
import { ipcRenderer, webUtils } from 'electron'

// The video area is a separate native window (mpv draws into it), so drops
// over the picture land here. Forward the dropped file paths to the app window.

window.addEventListener('dragenter', (event) => {
  event.preventDefault()
})

window.addEventListener('dragover', (event) => {
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
})

window.addEventListener('drop', (event) => {
  event.preventDefault()
  const files = Array.from(event.dataTransfer?.files ?? [])
  const paths: string[] = []
  for (const file of files) {
    try {
      const filePath = webUtils.getPathForFile(file)
      if (filePath) paths.push(filePath)
    } catch {
      /* skip files without a local path */
    }
  }
  if (paths.length > 0) ipcRenderer.send('drop:files', paths)
})
