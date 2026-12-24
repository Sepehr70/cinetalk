# CineTalk

**CineTalk is a free, open-source desktop video player that lets you talk to movie and series characters — and to the film itself — with real ratings, subtitle tools and spoiler-free answers.**

> A cross-platform desktop video player with spoiler-free AI chat for film and series characters. Windows and Linux.

CineTalk works on **Windows** and **Linux**. It opens a video, attaches a subtitle,
turns the subtitle into a structured script, finds the characters, and opens a
one-to-one chat with any character or with the film as a whole.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.0-blue.svg)](https://github.com/Sepehr70/cinetalk/releases/tag/v1.0)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-lightgrey.svg)](#installation)

![CineTalk with a film open, subtitles attached and the character chat ready](docs/ui-session.jpg)

---

## Download CineTalk 1.0

**Latest stable release: [Version 1.0 — Releases](https://github.com/Sepehr70/cinetalk/releases/tag/v1.0)**

| Platform | File | How to install |
|---|---|---|
| Windows 10/11 x64 | `CineTalk Setup 1.0.0.exe` (NSIS installer) | Double-click the file and follow the steps. |
| Windows 10/11 x64 | `CineTalk 1.0.0.msi` (MSI installer) | Double-click the file, or run `msiexec /i "CineTalk 1.0.0.msi"` in a terminal. |
| Linux | Not built yet — build from source with `npm run dist:linux` (see [Installation on Linux](#installation-on-linux)). | |

The Windows installers install for the current user only. They do not need
administrator rights. The installers are not code-signed, so Windows SmartScreen
may show "unknown publisher". Click **More info → Run anyway** to continue.

---

## Features

- **Chat with film characters.** CineTalk reads the subtitle, finds who speaks,
  builds a profile for each character (vocabulary, tone, relationships) and lets
  you talk to any of them. Characters answer in your language.
- **Spoiler-free by design.** A character only knows what the film has shown up
  to the current playback position. Pause at 00:45:00 and the character will not
  know what happens at 01:20:00. The future text never reaches the model.
- **Talk to the film itself.** The **🎬 The Film** tab answers questions about
  plot, themes, best moments, the meaning, the ending and a balanced critique.
- **Real ratings.** IMDb, Rotten Tomatoes, Metacritic and Letterboxd scores are
  fetched from the public sites with no API key. The film card also shows year,
  runtime, genres, director and cast. Ratings are cached for seven days.
- **Wrong film? Pick manually.** Search IMDb by title and lock this file to the
  correct title. Ratings and facts are fetched again for it.
- **Subtitles: manual first, auto on demand.** Load a local `.srt`, `.vtt`,
  `.ass`, `.ssa` or `.sub` file, or download one from OpenSubtitles. Series are
  recognised from the file name (`S01E03`, `1x03`, `Season 1 Episode 3`).
- **Subtitle tools.** Search matches with year and download count, dual
  subtitles (for example Persian + English), timing offset saved per film,
  subtitle text size, color, outline and position.
- **Playback engine: [mpv](https://mpv.io).** MKV, H.265, AV1, hardware
  decoding, audio tracks and dual subtitles work out of the box.
- **Any AI model.** OpenAI, Anthropic, Google Gemini, Ollama (fully offline),
  LM Studio, llama.cpp, vLLM, OpenRouter, Groq and any OpenAI-compatible API.
- **Fast model for film chat.** Set a faster or cheaper model for film chat only.
- **Short / Full answers.** Choose about 40 to 90 words, or up to 250 words.
- **Quick asks.** One-click questions: Summary, Best moment, Ending explained,
  Meaning, Critique.
- **Timestamp buttons.** `[00:12:30]` in an answer becomes a button that seeks
  the video to that moment.
- **Compare two characters.** Ask the same question to two characters and see
  both answers side by side.
- **Script panel.** See the parsed lines and speakers, search the script, and
  click a line to jump there.
- **Library with resume.** Recent films resume at the saved position. Add a
  whole folder (up to 4 levels and 500 films).
- **Drag and drop.** Drop a video or a subtitle file anywhere on the window.
- **Customizable shortcuts.** Change every key except `Ctrl+O` and `Esc`.
- **Usage and cost estimate.** Settings shows request count, estimated tokens,
  the estimated total cost, the average cost per request and the public price
  used for the current model. Ollama shows $0. Unknown models show a note.
- **Backup and privacy.** Export or import a backup of the library, scripts and
  chats. Keys are encrypted with the OS keychain. No telemetry.
- **First-run guide.** A short three-step welcome dialog sets up the language
  model and the optional OpenSubtitles key.
- **Custom window.** Dark cinematic theme, remembered window size and position,
  fullscreen controls that fade out while you watch.

---

## Installation

### Installation on Windows

1. Open the [Version 1.0 release page](https://github.com/Sepehr70/cinetalk/releases/tag/v1.0).
2. Download `CineTalk Setup 1.0.0.exe` (recommended) or `CineTalk 1.0.0.msi`.
3. Run the file. The installer copies the app to
   `%LOCALAPPDATA%\Programs\cinetalk` and adds Start Menu and Desktop shortcuts.
4. If SmartScreen shows "unknown publisher", click **More info → Run anyway**.
5. Start **CineTalk** from the Start Menu or the Desktop shortcut.

The bundled mpv player is included in the Windows package. No extra software
is needed.

Where CineTalk keeps data on Windows:

| What | Where |
|---|---|
| Settings, script database, chat history | `%APPDATA%\CineTalk` |
| Subtitle cache, screenshots | `%LOCALAPPDATA%\CineTalk\cache` |
| Program files (per-user, no admin) | `%LOCALAPPDATA%\Programs\cinetalk` |

### Installation on Linux

Linux support is included in the source and in the build script
(`npm run dist:linux`, which builds `.AppImage` and `.deb` packages). No Linux
package has been built or tested in this release yet, so build it from source:

```bash
# Ubuntu 22.04+ or equivalent. X11 session recommended.
sudo apt install mpv libmpv2

git clone https://github.com/Sepehr70/cinetalk.git
cd cinetalk
npm install
npm run dist:linux      # creates .AppImage and .deb in dist/
```

Install the result:

```bash
# AppImage
chmod +x dist/CineTalk-1.0.0.AppImage
./dist/CineTalk-1.0.0.AppImage

# or Debian/Ubuntu package
sudo dpkg -i dist/cinetalk_1.0.0_amd64.deb
```

On Wayland, mpv opens its own video window. Playback and chat still work. Use
an X11 session for the embedded video window.

### Build and run from source (Windows and Linux)

Requirements: Node.js 20 or newer (24 recommended), npm 10 or newer. No Rust
toolchain and no C++ compiler are needed.

```bash
git clone https://github.com/Sepehr70/cinetalk.git
cd cinetalk

# Windows only: download the bundled mpv runtime once
npm run vendor:mpv

npm install
npm run dev              # development app with hot reload

npm run build            # production build
npm start                # run the production build
npm run dist:win         # Windows: .msi and NSIS .exe in dist/
npm run dist:linux       # Linux: .AppImage and .deb in dist/
```

`package-lock.json` is not stored in this repository. `npm install` creates it
locally from `package.json`.

---

## How to Use CineTalk

1. **Open a video.** Press `Ctrl+O`, click **Open**, or drop a video file on the
   window. (You can also add a folder to the library.)
2. **Add a subtitle.**
   - Click **+ Manual sub** and pick a local `.srt` / `.vtt` / `.ass` / `.ssa` /
     `.sub` file, or drop the subtitle on the window.
   - Or click **⇩ Auto sub** to let CineTalk find a subtitle on OpenSubtitles.
     Enter your OpenSubtitles key, username and password in **Settings** first.
   - The mode pill shows `SUB: MANUAL` or `SUB: AUTO`. Click it to switch.
3. **Set a language model.** Open **Settings** (the status bar items also open
   it), choose a provider and model, click **Test connection**, then **Save
   settings**. For offline use, install [Ollama](https://ollama.com), run
   `ollama pull llama3.1`, then choose provider `ollama` with model `llama3.1`.
4. **Watch and chat.**
   - Click **✦ Chat** (or press `C`) to see the character list.
   - Click a character and type a message. The character answers in your
     language, using only what the story has shown so far.
   - Press `V` to open the film chat and type a question right away.
   - Switch the chat panel with **🎭 Characters** / **🎬 The Film**.
5. **Ask the film.** Use the quick chips (**Summary**, **Best moment**, **Ending
   explained**, **Meaning**, **Critique**), choose **Short / Full**, or click a
   timestamp `[00:12:30]` in the answer to jump there.
6. **Fix a wrong film match.** In the film card, click **Wrong film? Pick
   manually**, search IMDb by title and pick the right title.
7. **Customize subtitles.** Use `[` and `]` to shift the subtitle by 0.5 s. Use
   **⇆ Second sub** to add dual subtitles. Change text size, color, outline and
   position in **Settings**.

### Keyboard shortcuts

| Action | Shortcut |
|---|---|
| Open a video | `Ctrl+O` |
| Play / pause | `Space` |
| Seek 10 s | `←` / `→` |
| Subtitles 0.5 s earlier / later | `[` / `]` |
| Fullscreen | `F` (`Esc` exits) |
| Hide / show subtitles on the video | `H` |
| Play faster / slower | `+` / `-` |
| Mute / unmute | `M` |
| Chat panel | `C` |
| Open the film chat and type a question | `V` |
| Help and shortcuts | `?` |

Every key except `Ctrl+O` and `Esc` can be changed in **Settings → Keyboard
shortcuts**.

### Supported AI providers

| Provider | Base URL | Notes |
|---|---|---|
| Google Gemini | `https://generativelanguage.googleapis.com` | Default model `gemini-flash-lite-latest`. Key is sent in the `x-goog-api-key` header. |
| OpenAI | `https://api.openai.com/v1` | — |
| Anthropic | `https://api.anthropic.com` | — |
| Ollama (offline) | `http://localhost:11434/v1` | No API cost. |
| OpenAI-compatible | For example `http://localhost:1234/v1` (LM Studio), llama.cpp, vLLM, OpenRouter, Groq | Use **Test connection** before saving. |

### OpenSubtitles key

1. Create a free account at <https://www.opensubtitles.com>.
2. Request an API key at <https://www.opensubtitles.com/en/consumers>.
3. Open **Settings → OpenSubtitles** and enter the key, username and password.
4. Click **Save settings**.

Keys are encrypted with the OS keychain and are masked in the UI.

---

## Screenshots

| Empty state | Installed build |
|---|---|
| ![CineTalk empty state](docs/ui-empty.jpg) | ![CineTalk installed build](docs/ui-installed.jpg) |

---

## Tests and Verification

```bash
npm run typecheck        # main + renderer TypeScript, strict
npm test                 # 86 unit tests
```

The tests cover the subtitle parser, OpenSubtitles hash, speaker attribution,
prompt builder (spoiler cutoff), provider normalization, retry backoff, mpv
IPC, fullscreen zone, shortcuts, title cleanup, usage counter, error log, scene
prompt, Persian suggestions, backup import, clear-all-chats, ratings parsers
(IMDb, Rotten Tomatoes, Metacritic, Letterboxd), manual IMDb link, film prompt,
short answers, timestamp parsing, film chat history and cost estimates.

Real integration tests use real services and skip cleanly when a prerequisite
is missing:

```bash
# OpenSubtitles: real search and download
OPENSUBTITLES_API_KEY=xxx OPENSUBTITLES_USERNAME=you OPENSUBTITLES_PASSWORD=pw \
npm run test:integration

# Gemini + real subtitle
GEMINI_API_KEY=xxx CINETALK_TEST_SRT="path/to/movie.srt" \
npm run test:integration

# Real ratings (no key needed)
npm run test:integration -- --test-name-pattern="real ratings"
```

The full technical architecture is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
The repository layout is:

```
cinetalk/
├─ electron/            main process, mpv IPC, subtitles, script, LLM, chat, ratings
├─ src/                 React renderer (components, shared types, styles)
├─ tests/               unit tests and real integration tests
├─ scripts/             UI probe, pipeline runner, icon and mpv helpers
├─ docs/                architecture, screenshots and analysis files
├─ build/               app icon
└─ vendor/mpv/          bundled mpv runtime (Windows, downloaded by npm run vendor:mpv)
```

---

## Privacy

- No telemetry.
- Network calls happen only for OpenSubtitles, the rating sites (IMDb, Rotten
  Tomatoes, Metacritic, Letterboxd) when the film chat opens, and the model you
  configure. With Ollama and cached ratings, the app is fully offline.
- Rating pages are public and need no API key. Only the film title and year are
  sent. Scores are cached locally for seven days.
- Keys are stored with Electron `safeStorage` (OS keychain backed).
- The subtitle cache and chat history stay on your computer.

---

## Known Limitations

1. **Video is a native child window.** mpv draws into its own child window over
   the video area. On Linux/Wayland, mpv opens its own window; playback and
   chat still work.
2. **Speaker attribution is approximate.** Subtitles rarely say who speaks.
   The heuristic uses labels, names and turn-taking. The optional LLM pass
   improves it. Very large casts in one scene can confuse both passes.
3. **OpenSubtitles quota.** The free plan has a daily download limit. CineTalk
   honours rate limits and caches every subtitle file.
4. **Installers are unsigned.** Windows SmartScreen shows "unknown publisher".
5. **Ratings depend on public web pages.** If a site changes its layout or
   blocks the request, that source shows "not available" and the other sources
   still work. Letterboxd lists films only; series have no Letterboxd score.
6. **Cost estimates are approximate.** Settings uses a built-in list of public
   list prices checked in December 2026. Prices change often and token counts
   are estimates. Fast-model requests are counted at the main model price.
7. **Linux packages are not built or tested in this release.** The build script
   and code path are included.
8. **mpv on some modified Windows images.** mpv 0.35 is bundled. On standard
   Windows 10/11 a newer mpv build should work; see
   [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and the README section in the
   release notes for details.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| "mpv was not found" | Run `npm run vendor:mpv` (Windows), or install mpv and put it on `PATH` |
| "Playback engine failed to start" | Run `vendor/mpv/mpv.exe --version` in a terminal and read the error |
| Subtitles never arrive | Settings → OpenSubtitles key + login. Without a key the API answers `403 You cannot consume this service` |
| Characters list is empty | The subtitle has no names to attribute; import a better subtitle |
| Chat says "No language model configured" | Settings → Test connection, then Save |
| Black video, working audio | GPU driver issue: try `--vo=gpu` (default) or set `hwdec=no` in `electron/main/mpv.ts` |
| Wayland: video in a separate window | Expected; run under X11 for embedding |
| App says "Playback engine is not running" | Check `vendor/mpv/mpv.exe --version`; a missing `api-ms-win-*` DLL means the OS image is modified |

---

## License

CineTalk is released under the [MIT License](LICENSE).

**Copyright (c) 2026 Sepehr Asaadi.** Anyone who uses, modifies or distributes
CineTalk, or a work based on it, must keep the name of the original author,
**Sepehr Asaadi**, in the license notice.

Third-party components:

- **mpv** is GPLv2+ and is bundled as a separate executable, invoked as a child
  process. FFmpeg inside mpv is LGPL/GPL depending on the build.
- **Electron** (MIT), **React** (MIT). Fonts are system fonts.

---

## Links

- Repository: <https://github.com/Sepehr70/cinetalk>
- Releases: <https://github.com/Sepehr70/cinetalk/releases>
- Version 1.0: <https://github.com/Sepehr70/cinetalk/releases/tag/v1.0>
- Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Issues: <https://github.com/Sepehr70/cinetalk/issues>
