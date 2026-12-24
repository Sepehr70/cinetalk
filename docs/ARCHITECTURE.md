# CineTalk — technical architecture

## 1. Why this stack

| Decision | Choice | Reason |
|---|---|---|
| Media engine | **mpv** via JSON IPC | Best codec coverage (MKV/H.265/AV1), hardware decode, dual subtitle tracks, audio tracks, screenshots. No libavcodec work for us. |
| Shell | **Electron** | The brief's fallback, chosen for a concrete reason: the primary option (Tauri + libmpv render addon) needs a Rust toolchain, a C++ compiler and WebView2 to build, and embedding libmpv inside Tauri's WebView is still experimental. Electron + mpv over IPC is stable on Windows and Linux, and packages with `electron-builder`. |
| Edge | preload `contextBridge` | Renderer has no Node access (`sandbox: true`, `contextIsolation: true`, CSP in `index.html`). |
| Storage | `node:sqlite` with JSON fallback | SQLite keyed by movie hash, but a runtime without `node:sqlite` still starts. |
| Secrets | Electron `safeStorage` | OS keychain-backed encryption, masked in the UI, never logged. |

Trade-off disclosed: Electron's runtime (~150 MB installed) is heavier than a Tauri
build (~10 MB). That is the price of a compiler-free, cross-platform pipeline.

## 2. Process layout

```
┌──────────────────────────────── Electron main ────────────────────────────────┐
│                                                                              │
│  BrowserWindow (app UI, frameless)     BrowserWindow (frameless, focusable)   │
│  ┌───────────────────────────────┐     ┌──────────────────────────────┐       │
│  │ React renderer                │     │ native HWND                  │       │
│  │ titlebar / playlist / controls│     │ mpv --wid=<hwnd> renders here │       │
│  │ script panel / chat panel     │     └──────────────────────────────┘       │
│  └──────────────┬────────────────┘                 ▲                          │
│                 │ contextBridge IPC                │ bounds from renderer     │
│  ┌──────────────▼──────────────────────────────────┴───────────────────────┐  │
│  │ services: settings · store · subtitles · script · chat · llm            │  │
│  └──────────────┬──────────────────────────────────────────────────────────┘  │
│                 │ newline-framed JSON over named pipe / unix socket          │
│            ┌────▼─────┐                                                       │
│            │ mpv.exe  │  JSON IPC: loadfile, seek, speed, sub-add, screenshot │
│            └──────────┘                                                       │
└──────────────────────────────────────────────────────────────────────────────┘
```

Why a separate native window instead of drawing mpv inside the page: Chromium
cannot composite a child HWND inside its web contents. The app therefore places
an empty frameless window exactly over the `VideoStage` element, tracks it on
resize/move, and lets mpv paint into it. All controls sit outside that rectangle
so nothing is ever covered. In fullscreen the side panels, title bar, status
bar and control bar hide, and the video stage fills the whole window; the
overlay tracks the video-stage rectangle. While fullscreen is active the main
process polls the cursor (`screen.getCursorScreenPoint`) every 100 ms and emits
`fullscreen-controls` when the cursor moves into the bottom 100 px strip
(`shouldShowControls` in `electron/main/fullscreen.ts`). The renderer then
shows the control bar, which shrinks the video stage and the overlay to make
room. The bar stays on screen while the cursor rests anywhere on it (the bar is
about 128 px high on a 1366×768 screen, so the main process adds the measured
bar height to the keep-open zone) and hides as soon as the cursor moves above
the bar. Keys and notifications reveal the bar for a few seconds through a
local timer. `Esc` or `F` exits.

Subtitles can be hidden on the video with `sub-visibility=false` while the
subtitle file stays attached and the script/chat pipeline keeps reading the
same active subtitle text. The `SUB: SHOWN` / `SUB: HIDDEN` pill and the `H`
key toggle this state.

Settings are validated in the renderer before save (base URL, model, token
range). The saved `subtitleSize` (80–140 %) maps to mpv `sub-font-size` when the
player starts and when settings are saved. The `?` dialog lists the quick
start and every shortcut (`HelpModal`), and the keys can be changed in Settings
(`shortcuts` in `Settings`, normalized by `src/shared/shortcuts.ts`).

Additional main-process state: `UsageTracker` (`usage.json` in the data
folder) counts model requests with estimated tokens from about four characters
per token, also per request kind (`byKind`, `tokensByKind`); `ErrorLog` keeps the newest 100 errors in memory for the Settings
dialog; `exportBackup()` copies `db/cinetalk.db` to a chosen file. Subtitle
timing offsets live in `subtitle_bindings.sub_delay` (migrated with `ALTER
TABLE` on old databases) and are applied on `sub-add`. Library positions are
saved every five seconds and restored with a `seek` after `file-loaded`. The
subtitle match picker uses `SubtitleService.searchForMovie` (clean title, year,
language) and `fetchById` for the chosen row. Window size, position,
maximized and fullscreen state are saved by the main process in
`settings.windowState` (debounced on resize/move and on close) and restored,
clamped to the screen work area, when the window is ready. `settings:save`
strips `windowState`, so the renderer can never overwrite it. Two extra
settings are handled the same way: `cheapModel` (optional fast model for film
chat) and `chatLayout` (`side` or `overlay`).

**Talk to the film:** the chat panel can switch from characters to the film
itself. `electron/main/ratings/index.ts` fetches real scores with no API key:
IMDb uses its public suggestion endpoint (pick by title, year and film/series
type) then its GraphQL endpoint for the rating, votes, plot, cast, director,
genres and runtime; Rotten Tomatoes uses its public search page and reads the
`criticsScore` / `audienceScore` blocks from the title page; Metacritic reads
the `Metascore` JSON-LD block from the movie or TV page (direct slug, then site
search); Letterboxd reads the `ratingValue` / `ratingCount` JSON-LD block from
the direct film page (films only; series skip it with a note). All four run in
parallel with `Promise.allSettled`, so a broken page only adds a note.
`MovieFacts` are stored in the `movie_facts` table (JSON fallback
`facts-*.json`) and reused for seven days; the refresh button forces a new
lookup. A manual pick (`movie:link`) stores an IMDb id, title and year in the
`movie_links` table per file; `fetchMovieFacts` then skips the IMDb title search
and uses that id. `buildMovieSystemPrompt` (`electron/main/chat/moviePrompt.ts`)
injects the exact ratings block with a hard no-guessing rule (Letterboxd line
always present, marked `not available` when missing), the metadata block, and
the whole transcript sampled across the runtime (first and last lines always
kept). Unlike the character prompt there is no time cutoff, because the viewer
asked to talk to the whole film. Film chat rows use the reserved character key
`__the_film__` under the film key, have their own history, are cleared by Clear
all chats, and use a 900-token reply budget (`350` in Short mode) so analysis
is not cut to three lines. `UsageTracker` also stores estimated tokens per
request kind (`tokensByKind`), which feeds the film chat token counter.
`src/shared/pricing.ts` holds the public list-price table for common Gemini,
GPT and Claude models (USD per 1M input and output tokens, checked December
2026) with exact, snapshot, vendor-prefix and dotted-name lookup, plus
`estimateUsageCost` for the total, per-request and per-kind estimates shown in
Settings.

## 3. Data flow

```mermaid
sequenceDiagram
    participant U as User
    participant R as Renderer
    participant M as Main
    participant O as OpenSubtitles
    participant S as Store
    participant V as mpv
    participant L as LLM

    U->>R: open film
    R->>M: media:open(path)
    M->>M: describeMedia: moviehash + title/year
    M->>V: loadfile
    V-->>M: file-loaded
    M->>O: GET /subtitles?query&languages&moviehash
    O-->>M: ranked results
    M->>O: POST /download {file_id}
    O-->>M: .srt link
    M->>M: cache .devdata/subtitles/*.srt
    M->>V: sub-add <srt> select
    M->>M: parse cues -> attribute speakers -> profiles
    M->>S: save script
    M-->>R: script + characters
    U->>R: select character, send message
    R->>M: chat:send
    M->>M: prompt builder (cues with start <= time-pos)
    M->>L: chat completion
    L-->>M: reply
    M->>S: save chat turn
    M-->>R: bubble
```

## 4. Knowledge boundary

`buildSystemPrompt` receives the script and `currentTime = mpv time-pos`.
Everything injected is filtered:

```ts
const known = script.cues.filter((cue) => cue.start <= currentTime)
```

- `sampleLines()` picks up to 36 of the character's own lines from `known`.
- `sceneContext()` picks lines from the last 150 s of `known`.
- The prompt states the cutoff explicitly and instructs the model to deflect
  questions about later events, in character.

The unfiltered script never enters the model context, so "the future" cannot
leak through retrieval, summarisation or few-shot examples. A test asserts that
a line at 00:30:00 is absent from a prompt built at 00:00:20 and present at
00:31:40.

## 5. Speaker attribution

1. **Explicit labels** `NAME: text` (confidence 0.95) — rare in consumer .srt.
2. **Vocatives** `"Gandalf, listen to me"` identify the listener, so the speaker
   is the other participant (0.6).
3. **Turn taking** inside a 12 s scene window between the two strongest name
   candidates (0.35–0.5).
4. **LLM refinement** (optional): the script is sent in 120-line chunks; the
   model answers `{"lines":[{"line_index":n,"speaker":"Name"}]}` and every
   recognised line is applied at confidence 0.85. Malformed JSON is discarded,
   so a weak model can only fail, never break the pipeline.

Candidate names come from capitalised tokens that also occur mid-sentence,
excluding stopwords, with a lower frequency bar for short clips.

## 6. Provider abstraction

One interface, four request shapes, one internal `ChatTurn[]`:

| Provider | Endpoint | Normalisation |
|---|---|---|
| `openai`, `openai-compatible` | `POST {base}/chat/completions` | `choices[0].message.content` |
| `ollama` | `POST {base}/v1/chat/completions` | same; base gets `/v1` if missing |
| `anthropic` | `POST {base}/v1/messages` | system split out; `content[].text` joined |
| `gemini` | `POST {base}/v1beta/models/{model}:generateContent` | key in `x-goog-api-key`; `systemInstruction` + `contents`; `candidates[0].content.parts` joined; transient 429/5xx and network errors retried twice |

Switching providers needs no restart: the provider is built per request from
the current settings, and the settings dialog validates with a live probe
before saving.

## 7. Failure modes and mitigations

| Risk | Mitigation |
|---|---|
| OpenSubtitles quota / 429 | `fetchWithBackoff` honours `Retry-After`, 4 attempts, exponential delay; `X-RateLimit-Remaining` tracked; every download cached by title+year+language. |
| Hash miss | Falls back to title+year, then title-only search; ranking prefers hash matches, then downloads, then rating. |
| mpv missing | `findMpvBinary()` checks packaged resources, then `vendor/mpv`, then `PATH`; the UI shows the exact error from `mpv --version`. |
| mpv crashes | `exit` event surfaces a toast; `dispose()` kills the process tree on quit. |
| Wayland | `--wid` is X11-only; on Wayland mpv opens its own window and the app still drives it over IPC. Documented in README. |
| Model returns scene direction / breaks character | Prompt forbids narration and meta-talk, temperature 0.8, replies limited to 1–3 sentences. |
| Secrets on disk | `safeStorage` encryption; masked values are never written back as plain text. |
| Renderer compromise | Sandboxed renderer, no Node, strict CSP, `setWindowOpenHandler` denies popups. |

## 8. API surface (preload)

`window.persona` exposes: `status`, `info`, `pickVideo`, `pickSubtitle`,
`openMedia`, `command`, `setVideoBounds`, `setOverlayVisible`, `toggleFullscreen`,
`minimize`, `maximize`, `close`, `getScript`, `library`, `fetchSubtitles`,
`importSubtitle`, `searchSubtitles`, `downloadSubtitle`, `chooseSecondarySubtitle`,
`setSecondarySubtitle`, `clearSecondarySubtitle`, `chatSend`, `chatScene`,
`chatHistory`, `chatClear`, `clearAllChats`, `previewPrompt`, `movieFacts`,
`searchMovies`, `linkMovie`,
`movieSend`, `movieHistory`, `movieClear`, `previewMoviePrompt`, `usage`,
`resetUsage`,
`errorLog`, `clearErrorLog`, `copyLog`, `exportBackup`, `importBackup`,
`addLibraryFolder`, `pathForFile`, `getSettings`, `saveSettings`,
`testProvider`, `clearCache`, `openPath`, `onEvent`. Each maps to one
`ipcMain.handle` channel with typed arguments. `pathForFile` wraps Electron
`webUtils.getPathForFile` so drag and drop works in the sandboxed renderer.
A second preload (`electron/preload/overlay.ts`) runs in the video overlay
window, prevents its default drop navigation, and sends dropped file paths on
`drop:files`; the main process re-emits them as a `drop` app event and the
app window runs the same drop handler as a drop on the main window.

Events flow the other way on a single `app:event` channel: `state`, `script`,
`script-progress`, `subtitle`, `settings`, `toast`, `error`, `fullscreen`,
`drop`, `chats-cleared`, `library-changed`.
Playback commands include `sub-visible` and `toggle-sub-visible` for hiding the
subtitle overlay without unloading the subtitle, `sub-delay` for an exact
saved timing offset, and `speed-step` for the `+` / `-` keys. Dual subtitles
use mpv's `sub-add` with `auto` and set `secondary-sid` to the new track; mpv
renders the secondary track at the top. `Store.importDatabase` replaces the
SQLite file (or JSON files) and keeps the old database as a temporary rollback
if the backup fails validation.

## 8.1 Verification scripts

- `scripts/run-pipeline.mjs <video> <srt> <out.json>` runs media identity,
  decoding, cue parsing, speaker attribution and profiles without the UI and
  writes the result as JSON (`docs/real-srt-run.json`).
- `tests/integration/*.test.mjs` call the real OpenSubtitles API, the real
  Gemini API and a real Ollama server, and skip when the prerequisite is absent.
  The Gemini test (`GEMINI_API_KEY`, `CINETALK_TEST_SRT`) checks the connection,
  a real speaker-refinement chunk and the chat knowledge boundary. The ratings
  test (`ratings.real.test.mjs`) needs no key: it fetches real IMDb, Rotten
  Tomatoes, Metacritic and Letterboxd scores for a film and a series and fails
  on a broken parser or source.
- `scripts/probe-ui.mjs <video>` opens a film in the app, drives the real UI over
  the Electron debugging port (no OS mouse or keyboard input) and checks playback,
  seek, pause, screenshot, subtitle mode buttons, chat gating and the settings
  dialog (`PROBE_INSTALLED=1 PROBE_EXE=<installed exe>` for the installed build).

## 9. Dev helpers

- Data folders: settings and the SQLite database in `%APPDATA%\CineTalk`,
  subtitle cache and screenshots in `%LOCALAPPDATA%\CineTalk\cache`.
  `PERSONAPLAY_DATA_DIR` overrides both (portable mode, `.devdata` in development).
- `PERSONAPLAY_OPEN=<video>` opens a file at start-up.
- `PERSONAPLAY_CAPTURE=<file.png>` saves a window screenshot and quits
  (used to produce `docs/*.png`).
- `npm run icon` redraws `build/icon.png` (pure Node, no image tools).
- `npm run vendor:mpv` downloads the Windows mpv runtime.
