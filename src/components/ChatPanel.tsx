import { useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react'
import { api } from '../api.ts'
import { formatTime, initials } from '../lib/format.ts'
import {
  SCENE_QUESTION,
  movieQuickAsksFor,
  movieSuggestionsFor,
  splitTimestamps,
  suggestionsFor
} from '../shared/chat.ts'
import type {
  ChatMessage,
  MovieAnswerLength,
  MovieCandidate,
  MovieFacts,
  ScriptDoc
} from '../shared/types.ts'

interface Props {
  script: ScriptDoc | null
  currentTime: number
  resetToken: number
  hasMedia: boolean
  mediaTitle: string
  cheapModel: string
  layout: 'side' | 'overlay'
  focusMovieToken: number
  onToggleLayout: () => void
  onClose: () => void
  onNotify: (message: string, kind?: 'info' | 'error') => void
  onPreviewPrompt: (character: string) => void
  onPreviewMoviePrompt: () => void
  onLoadSubtitleManually: () => void
  onLoadSubtitleAutomatically: () => void
}

interface CompareReply {
  name: string
  content: string
}

function cleanError(error: unknown): string {
  return (error as Error).message.replace(/^Error invoking remote method '.*?':\s*/, '')
}

/** Turns [hh:mm:ss] and [mm:ss] in a film answer into seek buttons. */
function renderMovieText(
  content: string,
  onSeek: (seconds: number) => void
): ReactNode[] {
  return splitTimestamps(content).map((part, index) =>
    part.type === 'time' ? (
      <button
        key={`t-${index}`}
        type="button"
        className="bubble-time"
        title={`Jump to ${part.text}`}
        onClick={() => onSeek(part.seconds ?? 0)}
      >
        ▶ {part.text}
      </button>
    ) : (
      part.text
    )
  )
}

export default function ChatPanel({
  script,
  currentTime,
  resetToken,
  hasMedia,
  mediaTitle,
  cheapModel,
  layout,
  focusMovieToken,
  onToggleLayout,
  onClose,
  onNotify,
  onPreviewPrompt,
  onPreviewMoviePrompt,
  onLoadSubtitleManually,
  onLoadSubtitleAutomatically
}: Props): JSX.Element {
  const [mode, setMode] = useState<'characters' | 'movie'>('characters')
  const [character, setCharacter] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState(false)
  const [customName, setCustomName] = useState('')
  const [search, setSearch] = useState('')
  const [compareOn, setCompareOn] = useState(false)
  const [compareName, setCompareName] = useState<string | null>(null)
  const [compareBusy, setCompareBusy] = useState(false)
  const [compareQuestion, setCompareQuestion] = useState('')
  const [compareResult, setCompareResult] = useState<CompareReply[] | null>(null)
  const [movieMessages, setMovieMessages] = useState<ChatMessage[]>([])
  const [moviePending, setMoviePending] = useState(false)
  const [facts, setFacts] = useState<MovieFacts | null>(null)
  const [factsBusy, setFactsBusy] = useState(false)
  const [factsError, setFactsError] = useState('')
  const [movieLength, setMovieLength] = useState<MovieAnswerLength>('full')
  const [movieFast, setMovieFast] = useState(false)
  const [movieTokens, setMovieTokens] = useState(0)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkQuery, setLinkQuery] = useState('')
  const [linkResults, setLinkResults] = useState<MovieCandidate[] | null>(null)
  const [linkBusy, setLinkBusy] = useState(false)
  const [linked, setLinked] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const movieInputRef = useRef<HTMLTextAreaElement>(null)

  const showMovie = mode === 'movie' || (!script && hasMedia)
  const activeMessages = showMovie ? movieMessages : messages
  const busy = pending || compareBusy

  useEffect(() => {
    if (!script) {
      setCharacter(null)
      setMessages([])
      setCompareOn(false)
      setCompareResult(null)
      return
    }
    setCharacter((current) => {
      if (current && script.characters.some((c) => c.name === current)) return current
      return script.characters[0]?.name ?? null
    })
  }, [script?.movieKey, script?.characters.length])

  // A new film starts on the character tab; the film tab is always one click away.
  useEffect(() => {
    setMode('characters')
    setLinkOpen(false)
    setLinkResults(null)
    setLinkQuery('')
    setLinked(false)
  }, [mediaTitle])

  // The film-chat shortcut opens this tab and puts the cursor in the box.
  useEffect(() => {
    if (focusMovieToken <= 0 || !hasMedia) return
    setMode('movie')
    const timer = window.setTimeout(() => movieInputRef.current?.focus(), 80)
    return () => window.clearTimeout(timer)
  }, [focusMovieToken])

  useEffect(() => {
    if (!character) {
      setMessages([])
      return
    }
    let alive = true
    void api
      .chatHistory(character)
      .then((history) => {
        if (alive) setMessages(history)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [character, script?.movieKey, resetToken])

  // A new character, film, mode or cleared history starts with an empty search area.
  useEffect(() => {
    setSearch('')
    setCompareResult(null)
  }, [character, script?.movieKey, resetToken, mode])

  // Load the film conversation and its real ratings when the film tab is open.
  useEffect(() => {
    if (!showMovie || !hasMedia) return
    let alive = true
    setMovieMessages([])
    setFacts(null)
    setFactsError('')
    setFactsBusy(true)
    void api
      .movieHistory()
      .then((history) => {
        if (alive) setMovieMessages(history)
      })
      .catch(() => {
        if (alive) setMovieMessages([])
      })
    void api
      .usage()
      .then((stats) => {
        const used = stats.tokensByKind?.movie
        if (alive) setMovieTokens((used?.prompt ?? 0) + (used?.completion ?? 0))
      })
      .catch(() => undefined)
    void api
      .movieFacts()
      .then((next) => {
        if (alive) setFacts(next)
      })
      .catch((error) => {
        if (alive) setFactsError(cleanError(error))
      })
      .finally(() => {
        if (alive) setFactsBusy(false)
      })
    return () => {
      alive = false
    }
  }, [showMovie, hasMedia, mediaTitle, resetToken])

  // Keep the second character valid for compare mode.
  useEffect(() => {
    if (!script) {
      setCompareName(null)
      setCompareOn(false)
      return
    }
    setCompareName((current) => {
      if (current && current !== character && script.characters.some((c) => c.name === current)) return current
      return script.characters.find((c) => c.name !== character)?.name ?? null
    })
  }, [character, script?.movieKey, script?.characters.length])

  useEffect(() => {
    if (!compareName || compareName === character) setCompareOn(false)
  }, [character, compareName])

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [activeMessages.length, pending, compareBusy, moviePending])

  const profile = script?.characters.find((c) => c.name === character) ?? null
  const otherCharacters = useMemo(
    () => (script ? script.characters.filter((c) => c.name !== character) : []),
    [script, character]
  )
  const suggestions = useMemo(
    () =>
      script
        ? suggestionsFor(
            script.language,
            script.cues
              .slice(0, 40)
              .map((cue) => cue.text)
              .join(' ')
          )
        : [],
    [script?.movieKey]
  )
  const movieSampleText = useMemo(
    () =>
      script
        ? script.cues
            .slice(0, 40)
            .map((cue) => cue.text)
            .join(' ')
        : '',
    [script?.movieKey]
  )
  const movieSuggestions = useMemo(
    () => movieSuggestionsFor(script?.language, movieSampleText),
    [script?.movieKey]
  )
  const movieQuickAsks = useMemo(
    () => movieQuickAsksFor(script?.language, movieSampleText),
    [script?.movieKey]
  )

  const needle = search.trim().toLowerCase()
  const visibleMessages = needle
    ? activeMessages.filter((message) => message.content.toLowerCase().includes(needle))
    : activeMessages
  const hasAnyRating = Boolean(
    facts &&
      (facts.ratings.imdb ||
        facts.ratings.rottenTomatoes ||
        facts.ratings.metacritic ||
        facts.ratings.letterboxd)
  )

  async function send(text: string): Promise<void> {
    if (!text.trim() || !character || pending) return
    const userMessage: ChatMessage = { role: 'user', content: text.trim(), at: Date.now() }
    setMessages((prev) => [...prev, userMessage])
    setDraft('')
    setPending(true)
    try {
      const reply = await api.chatSend(character, text.trim())
      setMessages((prev) => [...prev, reply])
    } catch (error) {
      onNotify(cleanError(error), 'error')
    } finally {
      setPending(false)
    }
  }

  async function sendMovie(text: string): Promise<void> {
    const content = text.trim()
    if (!content || !hasMedia || moviePending) return
    const userMessage: ChatMessage = { role: 'user', content, at: Date.now() }
    setMovieMessages((prev) => [...prev, userMessage])
    setDraft('')
    setMoviePending(true)
    try {
      const reply = await api.movieSend(content, {
        answerLength: movieLength,
        fast: movieFast && Boolean(cheapModel)
      })
      setMovieMessages((prev) => [...prev, reply])
      void api
        .usage()
        .then((stats) => {
          const used = stats.tokensByKind?.movie
          setMovieTokens((used?.prompt ?? 0) + (used?.completion ?? 0))
        })
        .catch(() => undefined)
    } catch (error) {
      onNotify(cleanError(error), 'error')
    } finally {
      setMoviePending(false)
    }
  }

  function seekTo(seconds: number): void {
    void api.command('seek', seconds)
  }

  async function searchMovieLink(): Promise<void> {
    const query = linkQuery.trim()
    if (!query || linkBusy) return
    setLinkBusy(true)
    try {
      setLinkResults(await api.searchMovies(query))
    } catch (error) {
      onNotify(cleanError(error), 'error')
    } finally {
      setLinkBusy(false)
    }
  }

  async function pickMovieLink(candidate: MovieCandidate): Promise<void> {
    if (linkBusy) return
    setLinkBusy(true)
    try {
      const next = await api.linkMovie(candidate)
      setFacts(next)
      setLinked(true)
      setLinkOpen(false)
      setLinkResults(null)
      setLinkQuery('')
      setMovieMessages([])
      onNotify(`This film is now linked to ${candidate.title}${candidate.year ? ` (${candidate.year})` : ''}`)
    } catch (error) {
      onNotify(cleanError(error), 'error')
    } finally {
      setLinkBusy(false)
    }
  }

  async function resetMovieLink(): Promise<void> {
    if (linkBusy) return
    setLinkBusy(true)
    try {
      setFacts(await api.linkMovie(null))
      setLinked(false)
      setLinkOpen(false)
      setLinkResults(null)
      onNotify('Film link reset to automatic matching')
    } catch (error) {
      onNotify(cleanError(error), 'error')
    } finally {
      setLinkBusy(false)
    }
  }

  async function sendCompare(text: string): Promise<void> {
    const target = compareName
    if (!text.trim() || !character || !target || target === character || compareBusy) return
    const question = text.trim()
    setCompareQuestion(question)
    setCompareResult(null)
    setDraft('')
    setCompareBusy(true)
    try {
      const [first, second] = await Promise.all([
        api.chatSend(character, question),
        api.chatSend(target, question)
      ])
      setCompareResult([
        { name: character, content: first.content },
        { name: target, content: second.content }
      ])
    } catch (error) {
      onNotify(cleanError(error), 'error')
    } finally {
      setCompareBusy(false)
    }
  }

  function sendCurrent(text: string): void {
    if (showMovie) {
      void sendMovie(text)
      return
    }
    if (compareOn && compareName && compareName !== character) void sendCompare(text)
    else void send(text)
  }

  async function askScene(): Promise<void> {
    if (!character || pending) return
    const userMessage: ChatMessage = { role: 'user', content: SCENE_QUESTION, at: Date.now() }
    setMessages((prev) => [...prev, userMessage])
    setPending(true)
    try {
      const reply = await api.chatScene(character)
      setMessages((prev) => [...prev, reply])
    } catch (error) {
      onNotify(cleanError(error), 'error')
    } finally {
      setPending(false)
    }
  }

  function applyCustomName(): void {
    const name = customName.trim()
    if (!name) return
    setCharacter(name)
    setCustomName('')
  }

  async function clearSession(): Promise<void> {
    if (!character) return
    if (!window.confirm(`Reset the conversation with ${character}?`)) return
    await api.chatClear(character)
    setMessages([])
    setCompareResult(null)
    onNotify(`Session with ${character} cleared`)
  }

  async function clearMovie(): Promise<void> {
    if (!hasMedia) return
    const label = facts?.title || mediaTitle || 'the film'
    if (!window.confirm(`Reset the conversation with ${label}?`)) return
    await api.movieClear()
    setMovieMessages([])
    onNotify(`Conversation with ${label} cleared`)
  }

  async function refreshFacts(): Promise<void> {
    if (!hasMedia || factsBusy) return
    setFactsBusy(true)
    setFactsError('')
    try {
      setFacts(await api.movieFacts(true))
    } catch (error) {
      setFactsError(cleanError(error))
    } finally {
      setFactsBusy(false)
    }
  }

  const compareActive = compareOn && Boolean(compareName) && compareName !== character
  const heading = showMovie ? facts?.title || mediaTitle || 'The Film' : character ?? 'Characters'
  const showFastToggle = Boolean(cheapModel)

  return (
    <aside className={`chat-panel ${showMovie ? 'movie-mode' : ''} ${layout === 'overlay' ? 'is-overlay' : ''}`}>
      <header className="panel-head">
        <div>
          <span className="eyebrow">{showMovie ? 'Talking to the film' : 'In character'}</span>
          <h3>{heading}</h3>
        </div>
        <div className="panel-head-actions">
          <button
            className="ghost small chat-layout-toggle"
            onClick={onToggleLayout}
            title={layout === 'overlay' ? 'Dock the chat beside the video' : 'Float the chat over the video'}
          >
            {layout === 'overlay' ? '◧' : '◨'}
          </button>
          {showMovie ? (
            <button
              className="ghost small"
              onClick={onPreviewMoviePrompt}
              title="Show the context the film receives"
              disabled={!hasMedia}
            >
              ⓘ
            </button>
          ) : (
            <button
              className="ghost small"
              onClick={() => character && onPreviewPrompt(character)}
              title="Show the prompt the character receives"
              disabled={!character}
            >
              ⓘ
            </button>
          )}
          <button
            className="ghost small"
            onClick={() => void (showMovie ? clearMovie() : clearSession())}
            title="Reset conversation"
            disabled={showMovie ? !hasMedia : !character}
          >
            ⌫
          </button>
          <button className="ghost small" onClick={onClose} title="Close chat">
            ✕
          </button>
        </div>
      </header>

      {hasMedia && (
        <div className="mode-switch" role="tablist" aria-label="Chat mode">
          <button
            className={`mode-tab characters-tab ${!showMovie ? 'active' : ''}`}
            onClick={() => setMode('characters')}
            disabled={!script}
            title={!script ? 'Load a subtitle to chat with characters' : 'Talk to the characters'}
          >
            🎭 Characters
          </button>
          <button
            className={`mode-tab movie-tab ${showMovie ? 'active' : ''}`}
            onClick={() => setMode('movie')}
            title="Talk to the film itself"
          >
            🎬 The Film
          </button>
        </div>
      )}

      {showMovie && (
        <>
          <div className="movie-facts">
            <div className="facts-row">
              {!facts && factsBusy && <span className="facts-loading">Loading ratings…</span>}
              {!facts && !factsBusy && factsError && <span className="facts-error">{factsError}</span>}
              {facts && !hasAnyRating && <span className="facts-missing">Ratings not available</span>}
              {facts?.ratings.imdb && (
                <span
                  className="rating-chip imdb"
                  title={`${facts.ratings.imdb.votes.toLocaleString()} votes on IMDb`}
                >
                  <b>IMDb</b>{' '}
                  {Number.isInteger(facts.ratings.imdb.score)
                    ? facts.ratings.imdb.score.toFixed(1)
                    : facts.ratings.imdb.score}
                  <small>/10</small>
                </span>
              )}
              {facts?.ratings.rottenTomatoes && (
                <span
                  className="rating-chip rt"
                  title={`${facts.ratings.rottenTomatoes.reviews?.toLocaleString() ?? ''} critic reviews on Rotten Tomatoes`}
                >
                  <b>RT</b> {facts.ratings.rottenTomatoes.tomatometer}%
                  {facts.ratings.rottenTomatoes.audience !== undefined && (
                    <small> · {facts.ratings.rottenTomatoes.audience}% audience</small>
                  )}
                </span>
              )}
              {facts?.ratings.metacritic && (
                <span className="rating-chip mc">
                  <b>Metacritic</b> {facts.ratings.metacritic.score}
                  <small>/100</small>
                </span>
              )}
              {facts?.ratings.letterboxd && (
                <span
                  className="rating-chip lb"
                  title={`${facts.ratings.letterboxd.votes.toLocaleString()} ratings on Letterboxd`}
                >
                  <b>Letterboxd</b> {facts.ratings.letterboxd.score.toFixed(2)}
                  <small>/5</small>
                </span>
              )}
            </div>
            {facts &&
              (facts.directors.length > 0 || facts.genres.length > 0 || facts.runtime || facts.cast.length > 0) && (
                <div className="facts-meta">
                  {[
                    facts.year ? String(facts.year) : '',
                    facts.runtime,
                    facts.genres.slice(0, 3).join(', '),
                    facts.directors.length ? `Dir. ${facts.directors.slice(0, 2).join(', ')}` : ''
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              )}
            {facts && facts.cast.length > 0 && (
              <div className="facts-meta facts-cast">
                Cast: {facts.cast.slice(0, 4).join(', ')}
              </div>
            )}
            {facts && (
              <div className="facts-sources">
                {facts.sources.length > 0 ? `Sources: ${facts.sources.join(', ')}` : 'No source answered'}
                {facts.fetchedAt ? ` · updated ${new Date(facts.fetchedAt).toLocaleString()}` : ''}
              </div>
            )}
            <div className="facts-actions">
              <button
                className="link-btn movie-link-toggle"
                onClick={() => {
                  setLinkOpen((open) => !open)
                  setLinkResults(null)
                }}
                disabled={!hasMedia}
                title="Pick the film by hand if the automatic match is wrong"
              >
                {linkOpen ? 'Close search' : 'Wrong film? Pick manually'}
              </button>
              {(linkOpen || linked) && (
                <button className="link-btn movie-link-reset" onClick={() => void resetMovieLink()} disabled={linkBusy}>
                  Automatic match
                </button>
              )}
            </div>
            {linkOpen && (
              <div className="movie-link-box">
                <div className="movie-link-row">
                  <input
                    className="movie-link-input"
                    placeholder="Search IMDb by title…"
                    aria-label="Search for the film title"
                    value={linkQuery}
                    onChange={(event) => setLinkQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        void searchMovieLink()
                      }
                    }}
                  />
                  <button
                    className="secondary small movie-link-search"
                    onClick={() => void searchMovieLink()}
                    disabled={!linkQuery.trim() || linkBusy}
                  >
                    {linkBusy ? '…' : 'Search'}
                  </button>
                </div>
                {linkResults && linkResults.length === 0 && (
                  <p className="hint movie-link-empty">No film or series found with that title.</p>
                )}
                {linkResults?.slice(0, 6).map((candidate) => (
                  <button
                    key={candidate.id}
                    className="movie-link-result"
                    disabled={linkBusy}
                    onClick={() => void pickMovieLink(candidate)}
                  >
                    {candidate.title}
                    {candidate.year ? ` (${candidate.year})` : ''}
                    <small> · {candidate.kind || 'title'}</small>
                  </button>
                ))}
              </div>
            )}
            <button
              className="ghost small movie-facts-refresh"
              onClick={() => void refreshFacts()}
              disabled={factsBusy || !hasMedia}
              title="Fetch fresh ratings from IMDb, Rotten Tomatoes, Metacritic and Letterboxd"
            >
              {factsBusy ? '…' : '↻'}
            </button>
          </div>

          {!script && (
            <div className="movie-hint">
              <p>
                No subtitle loaded. You can still ask about ratings and facts; load a subtitle so the film can
                quote scenes and find its best moments.
              </p>
              <div className="panel-empty-actions">
                <button className="secondary" onClick={onLoadSubtitleManually}>
                  Load subtitle file
                </button>
                <button className="secondary" onClick={onLoadSubtitleAutomatically}>
                  Find subtitle online
                </button>
              </div>
            </div>
          )}

          {activeMessages.length > 0 && (
            <div className="chat-search">
              <input
                type="search"
                placeholder="Search this chat"
                aria-label="Search this chat"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              {needle && (
                <span className="chat-search-count">
                  {visibleMessages.length} match{visibleMessages.length === 1 ? '' : 'es'}
                </span>
              )}
            </div>
          )}

          <div className="chat-list" ref={listRef}>
            {activeMessages.length === 0 && !needle && (
              <div className="chat-intro">
                <p>
                  You are talking to <strong>{facts?.title || mediaTitle || 'the film'}</strong> itself. It knows
                  its whole story, its meaning and its ratings — spoilers are allowed.
                </p>
                <div className="suggestions">
                  {movieSuggestions.map((s) => (
                    <button key={s} className="suggestion" onClick={() => sendCurrent(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {needle && visibleMessages.length === 0 && activeMessages.length > 0 && (
              <p className="hint chat-search-empty">No messages match “{search.trim()}”.</p>
            )}

            {visibleMessages.map((message, index) => (
              <div key={`${message.at}-${index}`} className={`bubble ${message.role}`}>
                <div className="bubble-avatar">{message.role === 'user' ? 'You' : '🎬'}</div>
                <div className="bubble-body">
                  <div className="bubble-text">
                    {message.role === 'assistant'
                      ? renderMovieText(message.content, seekTo)
                      : message.content}
                  </div>
                  <div className="bubble-meta">
                    {new Date(message.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </div>
                </div>
              </div>
            ))}

            {moviePending && (
              <div className="bubble assistant">
                <div className="bubble-avatar">🎬</div>
                <div className="bubble-body">
                  <div className="typing">
                    <span /> <span /> <span />
                  </div>
                </div>
              </div>
            )}
          </div>

          {movieQuickAsks.length > 0 && (
            <div className="movie-quick-asks" aria-label="Quick questions">
              {movieQuickAsks.map((ask) => (
                <button
                  key={ask.label}
                  className="suggestion movie-quick-ask"
                  onClick={() => sendCurrent(ask.question)}
                  disabled={!hasMedia || moviePending}
                >
                  {ask.label}
                </button>
              ))}
            </div>
          )}

          <div className="movie-options">
            <div className="movie-length-switch" role="group" aria-label="Answer length">
              <button
                className={`movie-length-short ${movieLength === 'short' ? 'active' : ''}`}
                onClick={() => setMovieLength('short')}
                title="Short answer (about 40 to 90 words)"
              >
                Short
              </button>
              <button
                className={`movie-length-full ${movieLength === 'full' ? 'active' : ''}`}
                onClick={() => setMovieLength('full')}
                title="Full answer with details"
              >
                Full
              </button>
            </div>
            {showFastToggle && (
              <button
                className={`link-btn movie-fast-toggle ${movieFast ? 'active' : ''}`}
                onClick={() => setMovieFast((value) => !value)}
                title={`Use the fast model (${cheapModel}) for this chat`}
              >
                ⚡ Fast model
              </button>
            )}
            <span className="movie-usage" title="Estimated tokens used by film chat requests so far">
              ≈{movieTokens.toLocaleString()} tokens
            </span>
          </div>

          <form
            className="chat-input movie-input"
            onSubmit={(event) => {
              event.preventDefault()
              sendCurrent(draft)
            }}
          >
            <textarea
              ref={movieInputRef}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  sendCurrent(draft)
                }
              }}
              placeholder="Ask the film anything… (Enter sends)"
              rows={2}
              disabled={!hasMedia || moviePending}
            />
            <button type="submit" className="primary" disabled={!draft.trim() || moviePending || !hasMedia}>
              Send
            </button>
          </form>
        </>
      )}

      {!showMovie && !script && (
        <div className="panel-empty">
          <p>No subtitle loaded — load one to chat with characters.</p>
          <p className="hint">
            The subtitle gives the characters their lines. You can hide it on the video later and still
            chat.
          </p>
          <div className="panel-empty-actions">
            <button className="secondary" onClick={onLoadSubtitleManually}>
              Load subtitle file
            </button>
            <button className="secondary" onClick={onLoadSubtitleAutomatically}>
              Find subtitle online
            </button>
          </div>
        </div>
      )}

      {!showMovie && script && script.characters.length === 0 && (
        <div className="panel-empty">
          <p>No characters were extracted from this subtitle. The heuristic needs named dialogue.</p>
          <p className="hint">Try another subtitle file, or check the Script panel to see the lines.</p>
        </div>
      )}

      {!showMovie && script && script.characters.length > 0 && (
        <>
          <div className="character-roster">
            {script.characters.slice(0, 14).map((c) => (
              <button
                key={c.name}
                className={`char-chip ${c.name === character ? 'active' : ''}`}
                onClick={() => setCharacter(c.name)}
                title={`${c.lineCount} lines · ${c.tone}`}
              >
                <span className="avatar">{initials(c.name)}</span>
                <span className="char-name">{c.name}</span>
                <span className="char-count">{c.lineCount}</span>
              </button>
            ))}
          </div>

          <div className="cast-picker">
            <select
              className="cast-select"
              aria-label="Choose a character"
              value={character && script.characters.some((c) => c.name === character) ? character : ''}
              onChange={(event) => {
                if (event.target.value) setCharacter(event.target.value)
              }}
            >
              {!(character && script.characters.some((c) => c.name === character)) && (
                <option value="">{character ? `${character} (typed)` : 'Choose a character…'}</option>
              )}
              {script.characters.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name} ({c.lineCount})
                </option>
              ))}
            </select>
            <input
              className="cast-name"
              list="cast-names"
              placeholder="Or type a name…"
              aria-label="Type a character name"
              value={customName}
              onChange={(event) => setCustomName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  applyCustomName()
                }
              }}
            />
            <datalist id="cast-names">
              {script.characters.map((c) => (
                <option key={c.name} value={c.name} />
              ))}
            </datalist>
            <button className="secondary small" onClick={applyCustomName} disabled={!customName.trim()} title="Talk to this character">
              Talk
            </button>
          </div>

          {profile && (
            <div className="character-note">
              <button
                className="ghost small scene-ask"
                onClick={() => void askScene()}
                disabled={busy}
                title="Ask what is happening in this scene right now"
              >
                🎬 About this scene
              </button>
              <button
                className="ghost small reset-chat"
                onClick={() => void clearSession()}
                title="Reset conversation with this character"
              >
                Reset conversation
              </button>
              {otherCharacters.length > 0 && (
                <button
                  className={`ghost small compare-toggle ${compareActive ? 'active' : ''}`}
                  onClick={() => setCompareOn((value) => !value)}
                  disabled={busy}
                  title="Ask one question to two characters and see both answers side by side"
                >
                  ⚖ Compare
                </button>
              )}
              <span className={`tone tone-${profile.tone}`}>{profile.tone}</span>
              {profile.relationships.slice(0, 3).map((r) => (
                <span key={r.name} className="relation">
                  {r.name} · {r.weight}
                </span>
              ))}
              <span className="knows">knows up to {formatTime(currentTime)}</span>
            </div>
          )}

          {compareActive && otherCharacters.length > 0 && (
            <div className="compare-bar">
              <span>Compare</span>
              <select
                className="compare-select"
                aria-label="Compare with"
                value={compareName ?? ''}
                onChange={(event) => setCompareName(event.target.value)}
              >
                {otherCharacters.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              <span className="dim">both answer your next message</span>
            </div>
          )}

          {activeMessages.length > 0 && (
            <div className="chat-search">
              <input
                type="search"
                placeholder="Search this chat"
                aria-label="Search this chat"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              {needle && (
                <span className="chat-search-count">
                  {visibleMessages.length} match{visibleMessages.length === 1 ? '' : 'es'}
                </span>
              )}
            </div>
          )}

          <div className="chat-list" ref={listRef}>
            {activeMessages.length === 0 && (
              <div className="chat-intro">
                <p>
                  You are talking to <strong>{character}</strong> at {formatTime(currentTime)} of the
                  film. They know only what has happened so far.
                </p>
                <div className="suggestions">
                  {suggestions.map((s) => (
                    <button key={s} className="suggestion" onClick={() => sendCurrent(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {needle && visibleMessages.length === 0 && (
              <p className="hint chat-search-empty">No messages match “{search.trim()}”.</p>
            )}

            {visibleMessages.map((message, index) => (
              <div key={`${message.at}-${index}`} className={`bubble ${message.role}`}>
                <div className="bubble-avatar">{message.role === 'user' ? 'You' : initials(character ?? '')}</div>
                <div className="bubble-body">
                  <div className="bubble-text">{message.content}</div>
                  <div className="bubble-meta">
                    {new Date(message.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    {message.knowledgeTime !== undefined && message.role === 'assistant'
                      ? ` · knew ${formatTime(message.knowledgeTime)}`
                      : ''}
                  </div>
                </div>
              </div>
            ))}

            {pending && (
              <div className="bubble assistant">
                <div className="bubble-avatar">{initials(character ?? '')}</div>
                <div className="bubble-body">
                  <div className="typing">
                    <span /> <span /> <span />
                  </div>
                </div>
              </div>
            )}

            {(compareQuestion || compareBusy) && compareName && (
              <div className="compare-result">
                <div className="compare-q">
                  <b>Both answer:</b> {compareQuestion}
                </div>
                <div className="compare-grid">
                  {[character, compareName].filter((name): name is string => Boolean(name)).map((name) => {
                    const reply = compareResult?.find((item) => item.name === name)
                    return (
                      <div className="compare-col" key={name}>
                        <div className="compare-name">
                          <span className="avatar">{initials(name)}</span>
                          {name}
                        </div>
                        {compareBusy || !reply ? (
                          <div className="typing">
                            <span /> <span /> <span />
                          </div>
                        ) : (
                          <div className="bubble-text">{reply.content}</div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>

          <form
            className="chat-input"
            onSubmit={(event) => {
              event.preventDefault()
              sendCurrent(draft)
            }}
          >
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  sendCurrent(draft)
                }
              }}
              placeholder={
                compareActive
                  ? `Ask ${character} and ${compareName}… (Enter sends)`
                  : character
                    ? `Speak to ${character}… (Enter sends, Shift+Enter adds a line)`
                    : 'Pick a character'
              }
              rows={2}
              disabled={!character || busy}
            />
            <button type="submit" className="primary" disabled={!draft.trim() || busy || !character}>
              Send
            </button>
          </form>
        </>
      )}
    </aside>
  )
}
