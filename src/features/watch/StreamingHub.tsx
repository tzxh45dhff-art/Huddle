import { useEffect, useRef, useState } from 'react'
import {
  ArrowDown, ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight, Film, History,
  Loader2, Play, Search, SlidersHorizontal, Users, X,
} from 'lucide-react'

import { StreamingSetup } from './StreamingSetup'
import { NetMirrorCatalog } from './NetMirrorCatalog'
import {
  catalogPage, discoverPage, netMirrorTitleUrl, openStreamingTitle, PROVIDERS, streamingDetails, streamingResume, streamKey,
  type CatalogPage, type Checkpoint, type DiscoverPage, type StreamDetails, type StreamOffer, type StreamProvider, type StreamTitle,
  type ViewingRequest,
} from './streaming'
import { formatTime, type WatchItem } from './types'
import { useExtensionInstalled } from './useExtensionInstalled'
import './streaming.css'

type Filter = 'all' | StreamProvider
type Kind = 'all' | StreamTitle['kind']

const providerOf = (key: string) => key.startsWith('net77:') ? 'net77' : key.startsWith('hotstar:') ? 'hotstar' : 'prime'
const yearLine = (item: StreamTitle) => [item.year, item.kind === 'series' ? 'Series' : item.runtime ? `${item.runtime} min` : 'Film', item.genres[0]].filter(Boolean).join('  ·  ')

function ProviderMark({ provider }: { provider: StreamProvider }) {
  return <span className={`stream-mark stream-mark-${provider}`}>{PROVIDERS[provider].name}</span>
}

function Art({ src, eager = false }: { src: string | null; eager?: boolean }) {
  return src ? <img key={src} src={src} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async"
    onError={(event) => { event.currentTarget.hidden = true }} /> : null
}

function TitleCard({ item, rank, onChoose }: { item: StreamTitle; rank?: number; onChoose: (item: StreamTitle) => void }) {
  return (
    <button type="button" className={rank ? 'stream-title-card stream-ranked-card' : 'stream-title-card'} onClick={() => onChoose(item)}
      aria-label={rank ? `Number ${rank}: show details for ${item.title}` : `Show details for ${item.title}`}>
      {rank && <span className="stream-rank" aria-hidden>{rank}</span>}
      <span className="stream-poster">
        <Film className="stream-poster-icon" aria-hidden />
        <Art src={item.poster} />
        <span className="stream-poster-badges">{item.offers.map(offer => <ProviderMark key={offer.provider} provider={offer.provider} />)}</span>
        <span className="stream-poster-peek">
          <span className="stream-peek-play"><Play size={17} fill="currentColor" aria-hidden /></span>
          {item.overview && <span>{item.overview}</span>}
        </span>
      </span>
      <strong title={item.title}>{item.title}</strong>
      <small>{yearLine(item)}</small>
    </button>
  )
}

function HeroSlide({ item, overline, eager, onChoose }: {
  item: StreamTitle; overline: string; eager: boolean; onChoose: (item: StreamTitle) => void
}) {
  return (
    <div className="stream-hero-slide">
      {/* Wide screens get the landscape still; a phone, where the cover is taller than it is wide,
          gets the portrait poster instead of a sliver cut from the middle of the still. */}
      <div className="stream-hero-art">
        {item.backdrop && (
          <picture>
            {item.poster && <source media="(max-width: 640px)" srcSet={item.poster} />}
            <img src={item.backdrop} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async"
              onError={(event) => { event.currentTarget.hidden = true }} />
          </picture>
        )}
      </div>
      <div className="stream-hero-content">
        <div className="stream-overline"><span />{overline}</div>
        <h2>{item.title}</h2>
        <span className="stream-hero-meta">{yearLine(item)}</span>
        <p>{item.overview}</p>
        <div className="stream-hero-actions">
          <button type="button" className="stream-action" onClick={() => onChoose(item)}><Play aria-hidden fill="currentColor" /> View title</button>
          <div className="stream-badges">{item.offers.map(offer => <ProviderMark key={offer.provider} provider={offer.provider} />)}</div>
        </div>
      </div>
    </div>
  )
}

/**
 * The featured titles, side by side, one screen each.
 *
 * It used to be one slide whose contents were swapped — nothing to swipe, only
 * dots to tap. Now every title sits in a real horizontal track that snaps a
 * title at a time: a trackpad or a finger swipes it, a mouse drags it, the
 * arrows and dots slide to a title, and the rotation moves it the same way.
 */
function HeroCarousel({ items, ranked, active, visible, onChoose }: {
  items: StreamTitle[]; ranked: boolean; active: boolean; visible: boolean; onChoose: (item: StreamTitle) => void
}) {
  const track = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const count = items.length

  const go = (next: number) => {
    const el = track.current
    if (!el) return
    const target = ((next % count) + count) % count
    el.scrollTo({ left: target * el.clientWidth, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }

  /* Whichever title the track has come to rest on is the current one — however it got there. */
  useEffect(() => {
    const el = track.current
    if (!el) return
    let frame = 0
    const onScroll = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setIndex(Math.round(el.scrollLeft / Math.max(1, el.clientWidth))))
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('scroll', onScroll)
    }
  }, [])

  /* A mouse can grab it too; on letting go it settles on the nearest title. */
  useEffect(() => {
    const el = track.current
    if (!el) return
    let from: { x: number; left: number } | null = null
    let dragged = false
    let settleTimer = 0
    /* Snapping back on, once a released drag has landed — and never later, in the middle of the next one. */
    const settle = () => {
      window.clearTimeout(settleTimer)
      el.removeEventListener('scrollend', settle)
      el.classList.remove('is-dragging')
    }
    const down = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || event.button !== 0) return
      window.clearTimeout(settleTimer)
      el.removeEventListener('scrollend', settle)
      from = { x: event.clientX, left: el.scrollLeft }
      dragged = false
    }
    const move = (event: PointerEvent) => {
      if (!from) return
      const dx = event.clientX - from.x
      if (!dragged && Math.abs(dx) < 6) return
      if (!dragged) {
        dragged = true
        el.classList.add('is-dragging')
      }
      el.scrollLeft = from.left - dx
    }
    const up = () => {
      if (!from) return
      const start = from
      from = null
      if (!dragged) return
      /* A short, deliberate flick is enough to move on — it needn't cross the halfway line. */
      const moved = el.scrollLeft - start.left
      const base = Math.round(start.left / el.clientWidth)
      go(Math.abs(moved) > el.clientWidth * 0.12 ? base + Math.sign(moved) : base)
      /* Snapping stays off until that slide lands, or it would pull straight back to where the drag began. */
      el.addEventListener('scrollend', settle)
      settleTimer = window.setTimeout(settle, 900)
    }
    const swallow = (event: MouseEvent) => {
      if (!dragged) return
      dragged = false
      event.preventDefault()
      event.stopPropagation()
    }
    el.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    el.addEventListener('click', swallow, true)
    return () => {
      settle()
      el.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      el.removeEventListener('click', swallow, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `go` reads the track, which never changes
  }, [count])

  useEffect(() => {
    if (count < 2 || paused || !visible || !active || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timer = window.setInterval(() => { if (!document.hidden) go(index + 1) }, 9000)
    return () => window.clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `go` reads the track, which never changes
  }, [count, paused, visible, active, index])

  return (
    <section className="stream-hero is-carousel" aria-roledescription="carousel" aria-label="Featured streaming titles"
      onPointerEnter={() => setPaused(true)} onPointerLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      <div className="stream-hero-track" ref={track} data-lenis-prevent>
        {items.map((item, i) => (
          <HeroSlide key={item.id} item={item} eager={i < 2} onChoose={onChoose}
            overline={ranked ? `#${i + 1} in India this week` : 'Featured in India'} />
        ))}
      </div>
      <button type="button" className="stream-hero-arrow is-left" aria-label="Previous featured title" onClick={() => go(index - 1)}><ChevronLeft aria-hidden /></button>
      <button type="button" className="stream-hero-arrow is-right" aria-label="Next featured title" onClick={() => go(index + 1)}><ChevronRight aria-hidden /></button>
      <div className="stream-hero-dots" role="group" aria-label="Featured titles">
        {items.map((item, i) => <button key={item.id} type="button" aria-label={`Feature ${item.title}`} aria-pressed={i === index} onClick={() => go(i)} />)}
      </div>
    </section>
  )
}

/**
 * A row you can move through with whatever you have.
 *
 * A trackpad or a finger already scrolls a row sideways. A plain mouse wheel
 * only goes up and down, and the row's scrollbar is thin enough to miss — so
 * with a mouse the shelves looked fixed. Here a mouse can also grab a row and
 * drag it, and the arrows know when there is nothing more on their side.
 */
function useRail(ready: boolean) {
  const rail = useRef<HTMLDivElement>(null)
  const [ends, setEnds] = useState({ start: true, end: false })

  useEffect(() => {
    const el = rail.current
    if (!el) return
    /* A row rests a few pixels in, snapped to its first cover's padding; that is still the start. */
    const measure = () => setEnds({ start: el.scrollLeft <= 12, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 12 })
    measure()
    el.addEventListener('scroll', measure, { passive: true })
    const resize = new ResizeObserver(measure)
    resize.observe(el)

    /* Drag with a mouse. Touch and pens scroll natively; this is only for the pointer that can't. */
    let from: { x: number; left: number } | null = null
    let dragged = false
    const down = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || event.button !== 0 || el.scrollWidth <= el.clientWidth) return
      from = { x: event.clientX, left: el.scrollLeft }
      dragged = false
    }
    const move = (event: PointerEvent) => {
      if (!from) return
      const dx = event.clientX - from.x
      if (!dragged && Math.abs(dx) < 6) return
      if (!dragged) {
        dragged = true
        el.classList.add('is-dragging')
      }
      el.scrollLeft = from.left - dx
    }
    const up = () => {
      from = null
      el.classList.remove('is-dragging')
    }
    /* A drag that ends on a cover is not a click on it. */
    const swallow = (event: MouseEvent) => {
      if (!dragged) return
      dragged = false
      event.preventDefault()
      event.stopPropagation()
    }
    el.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    el.addEventListener('click', swallow, true)
    return () => {
      el.removeEventListener('scroll', measure)
      resize.disconnect()
      el.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      el.removeEventListener('click', swallow, true)
    }
    /* A shelf renders nothing until it has titles, so the row may not exist on the first pass. */
  }, [ready])

  const move = (direction: number) => rail.current?.scrollBy({
    left: direction * (rail.current.clientWidth * 0.8),
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  })
  return { rail, ends, move }
}

function RailArrows({ ends, move }: { ends: { start: boolean; end: boolean }; move: (direction: number) => void }) {
  return (
    <>
      <button type="button" className="stream-rail-arrow is-left" data-hidden={ends.start} tabIndex={-1} aria-hidden onClick={() => move(-1)}><ChevronLeft /></button>
      <button type="button" className="stream-rail-arrow is-right" data-hidden={ends.end} tabIndex={-1} aria-hidden onClick={() => move(1)}><ChevronRight /></button>
    </>
  )
}

function Shelf({ label, items, ranked = false, onChoose }: {
  label: string; items: StreamTitle[]; ranked?: boolean; onChoose: (item: StreamTitle) => void
}) {
  const { rail, ends, move } = useRail(items.length > 0)
  if (!items.length) return null
  return (
    <section className="stream-shelf" aria-label={label}>
      <div className="stream-heading">
        <h2>{label}</h2>
        <div className="stream-arrows">
          <button type="button" aria-label={`Previous ${label.toLowerCase()} titles`} disabled={ends.start} onClick={() => move(-1)}><ChevronLeft aria-hidden /></button>
          <button type="button" aria-label={`More ${label.toLowerCase()} titles`} disabled={ends.end} onClick={() => move(1)}><ChevronRight aria-hidden /></button>
        </div>
      </div>
      <div className="stream-rail-wrap">
        <div className={ranked ? 'stream-rail stream-ranked-rail' : 'stream-rail'} ref={rail} data-lenis-prevent>
          {items.map((item, index) => <TitleCard key={item.id} item={item} rank={ranked ? index + 1 : undefined} onChoose={onChoose} />)}
        </div>
        <RailArrows ends={ends} move={move} />
      </div>
    </section>
  )
}

function ResumeRow({ room, items, busy, installed, onResume }: {
  room: boolean; items: Checkpoint[]; busy: boolean; installed: boolean; onResume: (item: Checkpoint) => void
}) {
  const { rail, ends, move } = useRail(items.length > 0)
  if (!items.length) return null
  return (
    <section className="stream-shelf" aria-label={room ? 'Resume with the room' : 'Continue watching'}>
      <div className="stream-heading">
        <h2>{room ? <Users aria-hidden /> : <History aria-hidden />}{room ? 'Resume with the room' : 'Continue watching'}</h2>
      </div>
      <div className="stream-rail-wrap">
      <div className="stream-resume-rail" ref={rail} data-lenis-prevent>
        {items.map(item => {
          const content = <>
            <span className="stream-resume-art"><Play size={20} fill="currentColor" aria-hidden /><Art src={item.thumbnail} /></span>
            <span className="stream-resume-info">
              <strong title={item.title}>{item.title}</strong>
              <span>{PROVIDERS[providerOf(item.mediaKey)].name} · {formatTime(item.position)}</span>
              <span className="stream-progress"><span style={{ width: item.duration ? `${Math.min(100, item.position / item.duration * 100)}%` : '0%' }} /></span>
            </span>
          </>
          return installed
            ? <button type="button" disabled={busy} className="stream-resume-card" key={item.mediaKey} onClick={() => onResume(item)}>{content}</button>
            : <a className="stream-resume-card" key={item.mediaKey} href={item.ref} target="_blank" rel="noopener noreferrer">{content}</a>
        })}
      </div>
      <RailArrows ends={ends} move={move} />
      </div>
    </section>
  )
}

export function StreamingHub({ roomId, current, ready, visible }: {
  roomId: string; current: WatchItem | null; ready: boolean; visible: boolean
}) {
  const [page, setPage] = useState<CatalogPage | null>(null)
  const [discover, setDiscover] = useState<DiscoverPage | null>(null)
  const [browseError, setBrowseError] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [input, setInput] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [kind, setKind] = useState<Kind>('all')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<CatalogPage | null>(null)
  const [searchError, setSearchError] = useState(false)
  const [more, setMore] = useState(false)
  const [moreNotice, setMoreNotice] = useState('')
  const [selected, setSelected] = useState<StreamTitle | null>(null)
  const [details, setDetails] = useState<StreamDetails | null>(null)
  const [detailsError, setDetailsError] = useState(false)
  const [season, setSeason] = useState('')
  const [resume, setResume] = useState<{ personal: Checkpoint[]; room: Checkpoint[] }>({ personal: [], room: [] })
  const [opening, setOpening] = useState(false)
  const [launchError, setLaunchError] = useState('')
  const extension = useExtensionInstalled()
  const [major, minor] = (extension ?? '').split('.').map(Number)
  const installed = major > 0 || minor >= 8
  const netMirrorInstalled = major > 0 || minor >= 9
  const showOfficialCatalog = filter !== 'net77'
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!visible) return
    let active = true
    setBrowseError(false)
    catalogPage(roomId).then((next) => { if (active) setPage(next) }).catch(() => { if (active) setBrowseError(true) })
    // The shelves are extra: without them the page falls back to the plain browse list.
    discoverPage(roomId).then((next) => { if (active) setDiscover(next) }).catch(() => undefined)
    return () => { active = false }
  }, [roomId, visible, refresh])

  useEffect(() => {
    if (!visible || !query || !showOfficialCatalog) return
    let active = true
    setResults(null)
    setSearchError(false)
    catalogPage(roomId, { q: query })
      .then((value) => { if (active) setResults(value) })
      .catch(() => { if (active) setSearchError(true) })
    return () => { active = false }
  }, [roomId, visible, query, refresh, showOfficialCatalog])

  useEffect(() => {
    if (!visible) return
    let active = true
    const load = () => {
      if (!document.hidden) void streamingResume(roomId)
        .then((value) => { if (active) setResume(value) }).catch(() => undefined)
    }
    load()
    window.addEventListener('focus', load)
    document.addEventListener('visibilitychange', load)
    return () => {
      active = false
      window.removeEventListener('focus', load)
      document.removeEventListener('visibilitychange', load)
    }
  }, [roomId, visible, current?.id])

  useEffect(() => {
    if (!selected || !visible) return
    const panel = dialog.current
    if (!panel?.open) panel?.showModal()
    return () => { panel?.close(); trigger.current?.focus() }
  }, [selected, visible])

  useEffect(() => {
    if (!selected || selected.kind !== 'series') return
    let active = true
    streamingDetails(roomId, selected.id).then((value) => {
      if (!active) return
      setDetails(value)
      setSeason(value.episodes[0]?.season ?? '')
    }).catch(() => { if (active) setDetailsError(true) })
    return () => { active = false }
  }, [roomId, selected])

  function choose(item: StreamTitle) {
    trigger.current = document.activeElement as HTMLElement | null
    setDetails(null)
    setDetailsError(false)
    setLaunchError('')
    setSeason('')
    setSelected(item)
  }

  async function launch(input: Omit<ViewingRequest, 'roomId'>) {
    if (opening) return
    setOpening(true)
    setLaunchError('')
    try {
      await openStreamingTitle({ ...input, roomId })
      setSelected(null)
    } catch (error) {
      setLaunchError(error instanceof Error ? error.message : 'Could not open the provider.')
    } finally {
      setOpening(false)
    }
  }

  async function loadMore() {
    if (!page?.next || more) return
    setMore(true)
    setMoreNotice('')
    try {
      const next = await catalogPage(roomId, { cursor: page.next })
      if (next.source === 'limited' || next.source === 'offline') {
        setMoreNotice(next.source === 'limited' ? 'The catalog has reached its free limit. Saved titles are still available.' : 'Couldn’t load more titles right now.')
      }
      setPage(current => ({
        ...next, titles: [...new Map([...(current?.titles ?? []), ...next.titles].map(item => [item.id, item])).values()],
        next: next.source === 'limited' || next.source === 'offline' ? current?.next ?? null : next.next,
      }))
    } catch {
      setMoreNotice('Couldn’t load more titles right now.')
    } finally {
      setMore(false)
    }
  }

  const matchesFilters = (item: StreamTitle) => (kind === 'all' || item.kind === kind) &&
    (filter === 'all' || item.offers.some(offer => offer.provider === filter))
  const browse = (page?.titles ?? []).filter(matchesFilters)
  const visibleResults = (results?.titles ?? []).filter(matchesFilters)
  // Lead every shelf with titles the page has not shown yet; repeats move to its end.
  const shown = new Set<string>()
  const shelves = (discover?.shelves ?? []).map(shelf => {
    const items = shelf.titles.filter(matchesFilters)
    const ordered = shelf.ranked ? items : [...items.filter(item => !shown.has(item.id)), ...items.filter(item => shown.has(item.id))]
    for (const item of items) shown.add(item.id)
    return { ...shelf, titles: ordered }
  }).filter(shelf => shelf.titles.length >= (shelf.ranked ? 3 : 4))
  const discovering = shelves.length > 0
  const heroPool = (shelves.find(shelf => shelf.ranked)?.titles ?? browse).filter(item => item.backdrop).slice(0, 6)
  const hero = heroPool[0] ?? browse.find(item => item.backdrop) ?? browse[0]
  const roomKey = current?.source === 'external' ? streamKey(current.ref) : null
  const roomProvider = roomKey ? providerOf(roomKey) : null
  const roomOpenUrl = current && roomKey && roomProvider === 'net77' && netMirrorInstalled
    ? netMirrorTitleUrl(roomKey.slice('net77:'.length), current.title) : current?.ref
  const chosenOffers = selected?.offers.filter(offer => filter === 'all' || offer.provider === filter) ?? []
  const seasons = [...new Set((details?.episodes ?? []).filter(episode => episode.offers.some(offer => filter === 'all' || offer.provider === filter)).map(episode => episode.season))]
  const selectedSeason = seasons.includes(season) ? season : seasons[0]
  const episodes = details?.episodes.filter(episode => episode.season === selectedSeason) ?? []
  const source = query ? results?.source : page?.source
  const sourceMessage = !showOfficialCatalog ? '' : source === 'limited' ? 'The free catalog limit has been reached. Previously loaded titles are still available.'
    : source === 'offline' ? 'The catalog feed is temporarily unavailable.'
    : source === 'unconfigured' ? 'The live catalog isn’t connected on this server.' : ''

  function offerButton(offer: StreamOffer, label: string, canSync = true) {
    const opensProvider = !installed || !canSync
    const content = <><span><b>{PROVIDERS[offer.provider].name}</b><small>{offer.access === 'free' ? 'Free to watch' : 'With subscription'}</small></span>
      {opensProvider ? <ArrowUpRight aria-hidden /> : <Play aria-hidden fill="currentColor" />}</>
    return opensProvider
      ? <a key={offer.provider} className="stream-offer" href={offer.url} target="_blank" rel="noopener noreferrer">{content}</a>
      : <button key={offer.provider} className="stream-offer" type="button" disabled={!ready || opening} onClick={() => void launch({
          url: offer.url, title: label, mode: roomKey && streamKey(offer.url) === roomKey ? 'join' : 'room', thumbnail: selected?.poster,
        })}>{content}</button>
  }

  return (
    <div className="stream-hub">
      {!query && showOfficialCatalog && heroPool.length > 1 && (
        <HeroCarousel items={heroPool} ranked={discovering && !!shelves.find(shelf => shelf.ranked)} active={!selected} visible={visible} onChoose={choose} />
      )}
      {!query && showOfficialCatalog && heroPool.length <= 1 && (
        <section className="stream-hero" aria-label="Featured streaming title">
          <div className="stream-hero-art"><Art src={hero?.backdrop ?? '/watch/streaming-marquee.jpg'} eager /></div>
          <div className="stream-hero-content">
            <div className="stream-overline"><span />{hero ? heroPool.includes(hero) && discovering ? `#${heroPool.indexOf(hero) + 1} in India this week` : 'Featured in India' : 'Streaming in India'}</div>
            <h2>{hero?.title ?? <>Find your next<br />watch.</>}</h2>
            {hero ? <><span className="stream-hero-meta">{yearLine(hero)}</span><p>{hero.overview}</p></>
              : <p>Choose a movie or series and watch it with your room.</p>}
            <div className="stream-hero-actions">
              {hero
                ? <button type="button" className="stream-action" onClick={() => choose(hero)}><Play aria-hidden fill="currentColor" /> View title</button>
                : <a className="stream-action" href="#stream-search"><Search aria-hidden /> Find a title</a>}
              <div className="stream-badges">{(hero?.offers.map(offer => offer.provider) ?? ['prime', 'hotstar'] as const).map(provider => <ProviderMark key={provider} provider={provider} />)}</div>
            </div>
          </div>
        </section>
      )}

      <div className="stream-content">
        <div className="stream-toolbar" id="stream-search">
          <form className="stream-search-form" role="search" onSubmit={(event) => { event.preventDefault(); setQuery(input.trim()) }}>
            <Search aria-hidden />
            <input type="search" aria-label="Search streaming movies and shows" placeholder="Search movies and series" maxLength={100} value={input} onChange={(event) => {
              setInput(event.target.value)
              if (!event.target.value) setQuery('')
            }} />
            <button type="submit" disabled={!input.trim()}>Search</button>
          </form>
          <div className="stream-filters">
            <div className="stream-filter-pills" role="group" aria-label="Streaming service">
              {(['all', 'hotstar', 'prime', 'net77'] as const).map(provider => (
                <button key={provider} type="button" aria-pressed={provider === filter} onClick={() => setFilter(provider)}>{provider === 'all' ? 'All services' : PROVIDERS[provider].name}</button>
              ))}
            </div>
            <label className="stream-type"><SlidersHorizontal aria-hidden /><select aria-label="Title type" value={kind} onChange={e => setKind(e.target.value as Kind)}>
              <option value="all">Movies & series</option><option value="movie">Movies</option><option value="series">Series</option>
            </select></label>
          </div>
        </div>

        {roomProvider && current && roomOpenUrl && <div className="stream-current">
          <span className="stream-current-icon"><Users aria-hidden /></span>
          <span><small>On in this room</small><strong>{current.title}</strong></span>
          {(roomProvider === 'net77' ? netMirrorInstalled : installed) ? <button type="button" className="stream-link-button" disabled={!ready || opening}
            onClick={() => void launch({ url: roomOpenUrl, title: current.title, mode: 'join' })}>Join now <ArrowRight aria-hidden /></button>
          : <a className="stream-link-button" href={roomOpenUrl} target="_blank" rel="noopener noreferrer">Open on {PROVIDERS[roomProvider].name}<ArrowUpRight aria-hidden /></a>}
        </div>}

        {!selected && launchError && <p className="stream-notice" role="alert">{launchError}</p>}
        {sourceMessage && <p className="stream-notice" role="status">{sourceMessage}</p>}

        {query && filter === 'net77' && <div className="stream-heading">
          <h2>Results for “{query}”</h2>
          <button type="button" className="stream-link-button" onClick={() => { setInput(''); setQuery('') }}><X aria-hidden /> Clear</button>
        </div>}
        {showOfficialCatalog && (query ? (
          <section className="stream-shelf" aria-label="Search results">
            <div className="stream-heading"><h2>Results for “{query}”</h2><button type="button" className="stream-link-button" onClick={() => { setInput(''); setQuery('') }}><X aria-hidden /> Clear</button></div>
            {!results && !searchError ? <p className="stream-notice" role="status"><Loader2 className="stream-spin" aria-hidden /> Checking availability…</p>
              : searchError ? <p className="stream-notice" role="alert">Couldn’t search the catalog. <button onClick={() => setRefresh(n => n + 1)}>Try again</button></p>
              : visibleResults.length ? <div className="stream-grid">{visibleResults.map(item => <TitleCard key={item.id} item={item} onChoose={choose} />)}</div>
              : <div className="stream-empty"><Search aria-hidden /><div><strong>{filter === 'all' ? 'No matches on Prime Video or JioHotstar' : 'No matching titles with these filters'}</strong>
                <p>Try another title, or open the provider and use the Huddle panel when it plays.</p>
                <div className="stream-empty-links">{Object.entries(PROVIDERS).map(([id, provider]) => <a key={id} href={provider.url} target="_blank" rel="noopener noreferrer">{provider.name} <ArrowUpRight aria-hidden /></a>)}</div>
              </div></div>}
          </section>
        ) : (
          <>
            <ResumeRow room={false} items={resume.personal} busy={!ready || opening} installed={installed} onResume={item => void launch({
              url: item.ref, title: item.title, mode: 'solo', position: item.position, thumbnail: item.thumbnail,
            })} />
            <ResumeRow room items={resume.room} busy={!ready || opening} installed={installed} onResume={item => void launch({
              url: item.ref, title: item.title, mode: item.mediaKey === roomKey ? 'join' : 'room', position: item.position, thumbnail: item.thumbnail,
            })} />
            {!page && !browseError && <div className="stream-skeleton" role="status" aria-label="Loading streaming titles">{[1, 2, 3, 4, 5].map(n => <span key={n} />)}</div>}
            {browseError && <p className="stream-notice" role="alert">Couldn’t reach the streaming catalog. <button type="button" onClick={() => setRefresh(n => n + 1)}>Try again</button></p>}
            {shelves.map(shelf => <Shelf key={shelf.id} label={shelf.label} items={shelf.titles} ranked={shelf.ranked} onChoose={choose} />)}
            {!discovering && browse.length > 0 && <Shelf label={filter === 'all' ? 'Popular right now' : `Popular on ${PROVIDERS[filter].name}`} items={browse.slice(0, 12)} onChoose={choose} />}
            {filter === 'all' && (['hotstar', 'prime'] as const).map(provider => <Shelf key={provider} label={`Popular on ${PROVIDERS[provider].name}`}
              items={browse.filter(item => item.offers.some(offer => offer.provider === provider)).slice(0, 20)} onChoose={choose} />)}
            {browse.length > (discovering ? 0 : 12) && <section className="stream-shelf" aria-label="All streaming titles"><div className="stream-heading"><h2>{discovering ? 'Keep exploring' : 'More to explore'}</h2></div>
              <div className="stream-grid">{browse.slice(discovering ? 0 : 12).map(item => <TitleCard key={item.id} item={item} onChoose={choose} />)}</div>
            </section>}
            {page && browse.length === 0 && <div className="stream-empty"><Film aria-hidden /><div><strong>{page.titles.length ? 'No titles with these filters' : 'Browse directly on a provider'}</strong>
              <p>{page.titles.length ? 'Try another service or load more titles.' : 'Open a movie or episode and use the Huddle panel to start it for the room.'}</p>
              {!page.titles.length && <div className="stream-empty-links">{Object.entries(PROVIDERS).map(([id, provider]) => <a key={id} href={provider.url} target="_blank" rel="noopener noreferrer">{provider.name} <ArrowUpRight aria-hidden /></a>)}</div>}
            </div></div>}
            {moreNotice && <p className="stream-notice" role="status">{moreNotice}</p>}
            {page?.next && <button type="button" className="stream-more" disabled={more} onClick={() => void loadMore()}>
              {more ? <Loader2 className="stream-spin" aria-hidden /> : <ArrowDown aria-hidden />}{more ? 'Loading titles…' : 'Load more titles'}
            </button>}
          </>
        ))}

        {visible && (filter === 'all' || filter === 'net77') && <NetMirrorCatalog
          roomId={roomId} query={query} kind={kind} installed={netMirrorInstalled} active={filter === 'net77'}
          busy={!ready || opening} onChoose={(item, poster) => void launch({
            url: netMirrorTitleUrl(item.id, item.title), title: item.title, mode: 'room', thumbnail: poster,
          })}
        />}

        <div className="stream-footer">
          <details><summary>Extension & playback setup</summary><StreamingSetup compact /></details>
          {(page?.titles.length || results?.titles.length) ? <div className="stream-credits">
            <a href="https://www.movieofthenight.com/about/api" target="_blank" rel="noopener noreferrer">Streaming availability by Movie of the Night <ArrowUpRight aria-hidden /></a>
            <a href="https://www.themoviedb.org/" target="_blank" rel="noopener noreferrer">Additional artwork by TMDB <ArrowUpRight aria-hidden /></a>
          </div> : null}
        </div>
      </div>

      <dialog ref={dialog} className="stream-dialog" aria-labelledby="stream-dialog-title" data-lenis-prevent onCancel={event => {
        event.preventDefault()
        setSelected(null)
      }}>
        {selected && <>
          <div className="stream-dialog-banner"><Art src={selected.backdrop ?? selected.poster} />
            <button type="button" autoFocus className="stream-dialog-close" aria-label="Close title details" onClick={() => setSelected(null)}><X aria-hidden /></button>
          </div>
          <div className="stream-dialog-body">
            <div className="stream-overline"><span />{selected.kind === 'series' ? 'Series' : 'Movie'}</div>
            <h2 id="stream-dialog-title">{selected.title}</h2>
            <div className="stream-hero-meta">{yearLine(selected)}</div>
            {selected.overview && <p>{selected.overview}</p>}
            {installed
              ? <p className="stream-handoff-hint">Press play if prompted. The room switches when playback starts.</p>
              : <details className="stream-dialog-setup"><summary>Set up the extension to watch together</summary><StreamingSetup compact /></details>}
            {launchError && <p className="stream-notice" role="alert">{launchError}</p>}
            {opening && <p className="stream-notice" role="status"><Loader2 className="stream-spin" aria-hidden /> Opening the provider…</p>}
            {selected.kind === 'movie' ? <>
              <h3>{installed ? 'Watch together on' : 'Open on'}</h3>
              <div className="stream-offers">{chosenOffers.map(offer => offerButton(offer, selected.title))}</div>
            </> : (
              <>
                <div className="stream-episode-heading"><h3>Episodes</h3>{seasons.length > 0 && <select aria-label="Season" value={selectedSeason} onChange={e => setSeason(e.target.value)}>
                  {seasons.map(value => <option key={value} value={value}>Season {value}</option>)}
                </select>}</div>
                {!details && !detailsError && <p className="stream-notice" role="status"><Loader2 className="stream-spin" aria-hidden /> Loading episodes…</p>}
                {(detailsError || (details && !seasons.length)) && <>
                  <p className="stream-notice">Open the series to select an episode. Once it plays, start the room from the Huddle panel.</p>
                  <div className="stream-offers">{chosenOffers.map(offer => offerButton(offer, selected.title, false))}</div>
                </>}
                <div className="stream-episodes">{episodes.map(episode => {
                  const offers = episode.offers.filter(offer => filter === 'all' || offer.provider === filter)
                  if (!offers.length) return null
                  const title = `${selected.title} · S${episode.season} E${episode.episode}`
                  return <article key={`${episode.season}:${episode.episode}`}>
                    <div><small>Episode {episode.episode}</small><strong>{episode.title || title}</strong></div>
                    <div className="stream-offers">{offers.map(offer => offerButton(offer, title))}</div>
                  </article>
                })}</div>
              </>
            )}
          </div>
        </>}
      </dialog>
    </div>
  )
}
