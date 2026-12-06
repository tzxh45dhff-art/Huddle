import { createHash } from 'node:crypto'

import { env } from '../config/env.js'
import { prisma } from '../models/prisma.js'

type Provider = 'prime' | 'hotstar'

export type StreamOffer = {
  provider: Provider
  access: 'subscription' | 'free'
  url: string
}

export type StreamTitle = {
  id: string
  title: string
  kind: 'movie' | 'series'
  year: number | null
  overview: string
  runtime: number | null
  genres: string[]
  poster: string | null
  backdrop: string | null
  offers: StreamOffer[]
}

export type StreamEpisode = {
  season: string
  episode: string
  title: string
  offers: StreamOffer[]
}

type CatalogPage = { titles: StreamTitle[]; next: string | null }
type CatalogDetails = { title: StreamTitle | null; episodes: StreamEpisode[] }
type Source = 'live' | 'cached' | 'offline' | 'limited' | 'unconfigured'

const apiBase = 'https://api.movieofthenight.com/v4'
const ttl = 24 * 60 * 60 * 1000
const pending = new Map<string, Promise<{ value: unknown; source: Source }>>()
const noPage: CatalogPage = { titles: [], next: null }

// The catalog CDN can serve the wrong artwork even under the correct show ID.
// Replace only the affected assets, using verified artwork for each exact series.
const artworkCorrections = new Map<string, Partial<Pick<StreamTitle, 'poster' | 'backdrop'>>>([
  ['24974419', { poster: 'https://image.tmdb.org/t/p/w500/tcPc5ZMBO4y2BtCJMe3o2nwZb2B.jpg' }], // Off Campus (TMDB tv/273240)
  ['25946853', { // Carrie (2026; TMDB tv/288673)
    poster: 'https://image.tmdb.org/t/p/w500/6mUMquPQBFJGqTACS3Azkwwrx8d.jpg',
    backdrop: 'https://image.tmdb.org/t/p/w780/9yCJtipMeDe8uAdSJKvw8BnYfRz.jpg',
  }],
])

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const short = (value: unknown, limit = 200) => typeof value === 'string' ? value.trim().slice(0, limit) : ''
const numeric = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null

export function streamingIdentity(raw: string) {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
    const host = url.hostname
    const hotstar = host === 'hotstar.com' || host === 'www.hotstar.com'
    const prime = /^(?:www\.)?(?:primevideo\.com|amazon\.(?:in|com))$/.test(host)
    const gti = host === 'app.primevideo.com' && url.pathname === '/detail'
      ? url.searchParams.get('gti') : null
    if (gti && /^amzn1\.dv\.gti\.[a-f0-9-]{36}$/i.test(gti)) {
      const link = new URL('https://app.primevideo.com/detail')
      link.searchParams.set('gti', gti.toLowerCase())
      if (url.searchParams.get('action') === 'play') link.searchParams.set('action', 'play')
      return { provider: 'prime' as const, key: gti.toUpperCase(), url: link }
    }
    const id = hotstar
      ? /^\/in\/(?:movies|shows)\/.+?\/(\d+)(?:\/watch)?\/?$/.exec(url.pathname)?.[1]
      : prime ? /\/(?:detail|dp)\/([a-z0-9]+)(?:\/|$)/i.exec(url.pathname)?.[1] : undefined
    if (!id) return null
    return { provider: (hotstar ? 'hotstar' : 'prime') as Provider, key: hotstar ? id : id.toUpperCase(), url: new URL(url.origin + url.pathname) }
  } catch {
    return null
  }
}

function imageShowId(url: URL) {
  if (url.hostname !== 'cdn.movieofthenight.com') return undefined
  return /^\/show\/([^/]+)\//.exec(url.pathname)?.[1]
}

function art(id: string, ...values: unknown[]) {
  for (const value of values) {
    const url = URL.parse(short(value, 1500))
    if (url?.protocol !== 'https:' || url.username || url.password) continue
    const owner = imageShowId(url)
    if (owner && owner !== id) continue
    return url.href
  }
  return null
}

function correctedArtwork(item: StreamTitle): StreamTitle {
  return {
    ...item,
    poster: art(item.id, item.poster),
    backdrop: art(item.id, item.backdrop),
    ...artworkCorrections.get(item.id),
  }
}

export function correctedStreamingThumbnail(value: string | null) {
  const url = value && URL.parse(value)
  const id = url && imageShowId(url)
  return (id && artworkCorrections.get(id)?.poster) || value
}

function offers(data: unknown, preferPlayback = true): StreamOffer[] {
  const seen = new Set<Provider>()
  const options = list(object(data).in).map(object)
  options.sort((a, b) => Number(b.type === 'subscription') - Number(a.type === 'subscription'))
  return options.flatMap((option) => {
    const provider = object(option.service).id
    const access = option.type
    if ((provider !== 'prime' && provider !== 'hotstar') || (access !== 'subscription' && access !== 'free') ||
        seen.has(provider) || option.addon) return []
    const video = preferPlayback ? streamingIdentity(short(option.videoLink, 1000)) : null
    const verified = video?.provider === provider ? video : streamingIdentity(short(option.link, 1000))
    if (verified?.provider !== provider) return []
    if (typeof option.expiresOn === 'number' && option.expiresOn * 1000 <= Date.now()) return []
    seen.add(provider)
    return [{ provider, access, url: verified.url.href }]
  })
}

function title(value: unknown): StreamTitle | null {
  const row = object(value)
  const id = short(row.id, 64)
  const title = short(row.title)
  if (!/^[a-z0-9_-]+$/i.test(id) || !title || (row.showType !== 'movie' && row.showType !== 'series')) return null
  const imageSet = object(row.imageSet)
  const poster = object(imageSet.verticalPoster)
  const verticalBackdrop = object(imageSet.verticalBackdrop)
  const backdrop = object(imageSet.horizontalBackdrop)
  const horizontalPoster = object(imageSet.horizontalPoster)
  const links = offers(row.streamingOptions, row.showType === 'movie')
  if (!links.length) return null
  return {
    id, title, kind: row.showType,
    year: numeric(row.releaseYear) ?? numeric(row.firstAirYear),
    runtime: numeric(row.runtime),
    overview: short(row.overview, 900),
    genres: list(row.genres).map(value => short(object(value).name, 40)).filter(Boolean).slice(0, 6),
    poster: art(id, poster.w360, poster.w480, poster.w600, poster.w720, poster.w240, verticalBackdrop.w480, verticalBackdrop.w360),
    backdrop: art(id, backdrop.w1080, backdrop.w720, horizontalPoster.w1080, horizontalPoster.w720),
    offers: links,
  }
}

function parsePage(raw: unknown, search: boolean): CatalogPage {
  const response = object(raw)
  return {
    titles: list(search ? raw : response.shows).map(title).filter(row => row !== null),
    next: !search && response.hasMore === true && typeof response.nextCursor === 'string'
      ? response.nextCursor.slice(0, 600) : null,
  }
}

function parseDetails(raw: unknown): CatalogDetails {
  const row = object(raw)
  const episodes = list(row.seasons).flatMap((value, seasonIndex) => {
    const season = object(value)
    const seasonNumber = /^season\s+(\d+)$/i.exec(short(season.title))?.[1] ?? String(seasonIndex + 1)
    return list(season.episodes).flatMap((value, episodeIndex) => {
      const episode = object(value)
      const links = offers(episode.streamingOptions)
      if (!links.length) return []
      return [{ season: seasonNumber, episode: String(episodeIndex + 1), title: short(episode.title), offers: links }]
    })
  })
  return { title: title(raw), episodes }
}

const monthlyBudget = 1000
// Discovery shelves stop refreshing here, leaving the rest of the month's
// calls for searches and episode lists, which nothing else can answer.
const discoveryBudget = 800

async function reserve(limit = monthlyBudget) {
  const month = new Date().toISOString().slice(0, 7)
  return await prisma.$executeRaw`
    INSERT INTO StreamingCatalogBudget (month, used) VALUES (${month}, 1)
    ON CONFLICT (month) DO UPDATE SET used = used + 1 WHERE used < ${limit}
  ` > 0
}

function decode<T>(row: { payload: string } | null, fallback: T): T {
  try { return row ? JSON.parse(row.payload) as T : fallback } catch { return fallback }
}

async function fetchCached<T>(key: string, path: string, parse: (raw: unknown) => T, fallback: T,
  options: { ttl?: number; budget?: number; stale?: boolean } = {}) {
  const row = await prisma.streamingCatalogPage.findUnique({ where: { key } })
  const cached = decode(row, fallback)
  if (row && row.expiresAt.getTime() > Date.now()) return { value: cached, source: 'cached' as const }
  if (!env.streamingAvailabilityKey) return { value: cached, source: row ? 'cached' as const : 'unconfigured' as const }
  const running = pending.get(key)
  // An expired copy can answer now while the fresh one loads for the next visit.
  if (row && options.stale) {
    if (!running) void fetchCached(key, path, parse, fallback, { ...options, stale: false }).catch(() => undefined)
    return { value: cached, source: 'cached' as const }
  }
  if (running) return await running as { value: T; source: Source }
  const fetchPage = async (): Promise<{ value: T; source: Source }> => {
    if (!await reserve(options.budget)) return { value: cached, source: 'limited' }
    try {
      const response = await fetch(apiBase + path, {
        headers: { 'X-API-Key': env.streamingAvailabilityKey },
        signal: AbortSignal.timeout(6500),
        redirect: 'error',
      })
      if (response.status === 429) return { value: cached, source: 'limited' }
      if (!response.ok) return { value: cached, source: 'offline' }
      const value = parse(await response.json())
      const data = { payload: JSON.stringify(value), expiresAt: new Date(Date.now() + (options.ttl ?? ttl)) }
      await prisma.streamingCatalogPage.upsert({ where: { key }, update: data, create: { key, ...data } })
      return { value, source: 'live' }
    } catch {
      return { value: cached, source: 'offline' }
    }
  }
  const request = fetchPage()
  pending.set(key, request)
  try { return await request } finally { pending.delete(key) }
}

const digest = (value: string) => createHash('sha256').update(value).digest('base64url')
const normalize = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase('en').replace(/\s+/g, ' ')

async function lookupCatalog(query: string, cursor: string) {
  if (query) {
    const q = normalize(query)
    // Every already-fetched browse page is searchable without a catalog call.
    const pages = await prisma.streamingCatalogPage.findMany({
      where: { key: { startsWith: 'browse:' }, expiresAt: { gt: new Date() } },
      orderBy: { savedAt: 'desc' }, take: 200,
    })
    const local = new Map<string, StreamTitle>()
    for (const page of pages) {
      for (const item of decode(page, noPage).titles) {
        if (normalize(item.title).includes(q) && !local.has(item.id)) local.set(item.id, item)
      }
    }
    if ([...local.values()].some(item => normalize(item.title) === q)) {
      return { titles: [...local.values()].slice(0, 60), next: null, source: 'cached' as const }
    }

    const params = new URLSearchParams({ country: 'in', title: q, series_granularity: 'show' })
    const response = await fetchCached('search:' + digest(q), '/shows/search/title?' + params, (raw) => parsePage(raw, true), noPage)
    const combined = new Map([...local.values(), ...response.value.titles].map(item => [item.id, item]))
    return { titles: [...combined.values()].slice(0, 60), next: null, source: response.source }
  }

  const providers = ['hotstar', 'prime'] as const
  let cursors: Record<string, unknown> = { hotstar: '', prime: '' }
  if (cursor) {
    try { cursors = object(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))) } catch { cursors = {} }
  }
  // Load the services separately so a first page always has room for both.
  const pages = await Promise.all(providers.map(async (provider) => {
    if (typeof cursors[provider] !== 'string' || cursors[provider].length > 600) return null
    const params = new URLSearchParams({
      country: 'in', catalogs: `${provider}.subscription,${provider}.free`,
      series_granularity: 'show', order_by: 'popularity_1month',
    })
    const cursor = cursors[provider]
    if (cursor) params.set('cursor', cursor)
    const response = await fetchCached('browse:' + provider + ':' + digest(cursor),
      '/shows/search/filters?' + params, (raw) => parsePage(raw, false), noPage)
    return { ...response, provider, cursor }
  }))
  const titles = new Map<string, StreamTitle>()
  for (let index = 0; index < Math.max(...pages.map(page => page?.value.titles.length ?? 0)); index++) {
    for (const page of pages) {
      const entry = page?.value.titles[index]
      if (entry && !titles.has(entry.id)) titles.set(entry.id, entry)
    }
  }
  const sources = pages.map(page => page?.source)
  const source = sources.includes('live') ? 'live' : sources.includes('cached') ? 'cached'
    : sources.includes('limited') ? 'limited' : sources.includes('offline') ? 'offline' : 'unconfigured'
  const next = Object.fromEntries(pages.flatMap(page => {
    if (!page) return []
    if (page.value.next !== null) return [[page.provider, page.value.next]]
    return (source === 'live' || source === 'cached') && page.source !== 'live' && page.source !== 'cached'
      ? [[page.provider, page.cursor]] : []
  }))
  return { titles: [...titles.values()], next: Object.keys(next).length ? Buffer.from(JSON.stringify(next)).toString('base64url') : null, source }
}

export async function streamingCatalog(query: string, cursor: string) {
  const page = await lookupCatalog(query, cursor)
  // Apply corrections when serving the response, including existing cached pages.
  return { ...page, titles: page.titles.map(correctedArtwork) }
}

/**
 * The home page's shelves, in the order they are shown.
 *
 * Each shelf is one catalog call covering both services, cached for everyone.
 * Fast-moving shelves refresh daily; genres, languages and ratings barely move,
 * so they refresh every few days. That keeps the whole page near a dozen calls
 * a day, well inside the free plan.
 */
type Shelf = { id: string; label: string; path: string; days: number; ranked?: boolean }
const everyCatalog = 'prime.subscription,prime.free,hotstar.subscription,hotstar.free'
const day = 24 * 60 * 60 * 1000
const filters = (params: Record<string, string>) => '/shows/search/filters?' + new URLSearchParams({
  country: 'in', catalogs: everyCatalog, series_granularity: 'show', ...params,
})
const genre = (id: string, label: string, params: Record<string, string> = {}): Shelf =>
  ({ id: `genre-${id}`, label, days: 3, path: filters({ genres: id, order_by: 'popularity_1month', ...params }) })
const language = (code: string, label: string, params: Record<string, string> = {}): Shelf =>
  ({ id: `lang-${code}`, label, days: 3, path: filters({ show_original_language: code, order_by: 'popularity_1year', rating_min: '55', ...params }) })

export const discoverShelves: Shelf[] = [
  { id: 'top10', label: 'Top 10 in India this week', days: 1, ranked: true, path: filters({ order_by: 'popularity_1week' }) },
  { id: 'new', label: 'New on Prime Video & JioHotstar', days: 1, path: '/changes?' + new URLSearchParams({
    country: 'in', catalogs: everyCatalog, change_type: 'new', item_type: 'show',
  }) },
  { id: 'movies', label: 'Popular movies', days: 1, path: filters({ show_type: 'movie', order_by: 'popularity_1week' }) },
  { id: 'series', label: 'Binge-worthy series', days: 1, path: filters({ show_type: 'series', order_by: 'popularity_1month' }) },
  language('hi', 'Hindi hits'),
  genre('thriller', 'Edge-of-your-seat thrillers'),
  { id: 'acclaimed-movies', label: 'Critically acclaimed films', days: 7, path: filters({ show_type: 'movie', order_by: 'rating', rating_min: '75' }) },
  genre('comedy', 'Comedies to put on together'),
  language('ta', 'Tamil cinema & series'),
  genre('action', 'Action & adventure'),
  { id: 'acclaimed-series', label: 'Top-rated series', days: 7, path: filters({ show_type: 'series', order_by: 'rating', rating_min: '75' }) },
  language('te', 'Telugu blockbusters'),
  genre('crime', 'Crime & mystery'),
  genre('romance', 'Romance'),
  language('ml', 'Malayalam picks'),
  genre('horror', 'Horror night'),
  genre('scifi', 'Sci-fi & fantasy'),
  language('ko', 'Korean dramas', { show_type: 'series' }),
  genre('animation', 'Anime', { show_original_language: 'ja' }),
  genre('family', 'Family & animation'),
  { id: 'favourites', label: 'All-time favourites', days: 7, path: filters({ order_by: 'popularity_alltime' }) },
  genre('documentary', 'Documentaries'),
  genre('reality', 'Reality TV', { show_type: 'series' }),
  genre('history', 'History & war'),
]

/** `/changes` lists events, each naming a show; keep the shows in event order. */
function parseChanges(raw: unknown): CatalogPage {
  const response = object(raw)
  const shows = object(response.shows)
  const ids = [...new Set(list(response.changes).map(change => short(object(change).showId, 64)))]
  return { titles: ids.map(id => title(shows[id])).filter(row => row !== null), next: null }
}

/** A few shelves at a time: the catalog throttles bursts, and a cold page asks for all of them. */
async function inBatches<T, R>(items: T[], size: number, run: (item: T) => Promise<R>) {
  const results: R[] = []
  for (let index = 0; index < items.length; index += size) {
    results.push(...await Promise.all(items.slice(index, index + size).map(run)))
  }
  return results
}

export async function streamingDiscover() {
  const shelves = await inBatches(discoverShelves, 4, async (shelf) => {
    // Stored as browse pages, so title search can answer from them too.
    const response = await fetchCached('browse:shelf:' + shelf.id, shelf.path,
      shelf.id === 'new' ? parseChanges : (raw) => parsePage(raw, false), noPage,
      { ttl: shelf.days * day, budget: discoveryBudget, stale: true })
    const titles = response.value.titles.map(correctedArtwork)
    return {
      shelf: { id: shelf.id, label: shelf.label, ranked: Boolean(shelf.ranked), titles: shelf.ranked ? titles.slice(0, 10) : titles },
      source: response.source,
    }
  })
  const sources = shelves.map(entry => entry.source)
  const source: Source = sources.includes('live') ? 'live' : sources.includes('cached') ? 'cached'
    : sources.includes('limited') ? 'limited' : sources.includes('offline') ? 'offline' : 'unconfigured'
  return { shelves: shelves.map(entry => entry.shelf).filter(shelf => shelf.titles.length), source }
}

export async function streamingDetails(id: string) {
  const response = await fetchCached('details:' + id, '/shows/' + encodeURIComponent(id) + '?series_granularity=episode&country=in', parseDetails, { title: null, episodes: [] })
  const { title, episodes } = response.value
  return { title: title && correctedArtwork(title), episodes, source: response.source }
}
