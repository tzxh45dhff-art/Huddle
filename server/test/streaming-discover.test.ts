import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'

process.env.JWT_SECRET ??= 'streaming-discover-test'
const { discoverShelves, streamingDiscover } = await import('../src/services/streamingCatalog.service.js')
const { env } = await import('../src/config/env.js')
const { prisma } = await import('../src/models/prisma.js')

function stubPrisma(t: TestContext, target: object, methods: Record<string, unknown>) {
  const previous = Object.fromEntries(Object.keys(methods).map(key => [key, Reflect.get(target, key)]))
  Object.assign(target, methods)
  t.after(() => { Object.assign(target, previous) })
}

const show = (id: string) => ({
  id, title: `Show ${id}`, showType: 'movie',
  streamingOptions: { in: [{ service: { id: 'hotstar' }, type: 'subscription', link: `https://www.hotstar.com/in/movies/show/${id}` }] },
})

test('builds every shelf from one call each, ranked shelf capped at ten', async (t) => {
  const key = env.streamingAvailabilityKey
  env.streamingAvailabilityKey = 'fixture'
  t.after(() => { env.streamingAvailabilityKey = key })
  const saved: { key: string; expiresAt: Date }[] = []
  stubPrisma(t, prisma.streamingCatalogPage, {
    findUnique: async () => null,
    upsert: async ({ create }: { create: { key: string; expiresAt: Date } }) => { saved.push(create); return {} },
  })
  const limits: unknown[] = []
  stubPrisma(t, prisma, { $executeRaw: async (_: unknown, ...values: unknown[]) => { limits.push(values.at(-1)); return 1 } })
  const requested: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = new URL(input)
    requested.push(url.pathname)
    if (url.pathname.endsWith('/changes')) {
      return Response.json({ changes: [{ showId: '7' }, { showId: '7' }, { showId: '8' }], shows: { 7: show('7'), 8: show('8') } })
    }
    return Response.json({ shows: Array.from({ length: 20 }, (_, index) => show(String(index + 1))), hasMore: false })
  })

  const page = await streamingDiscover()
  assert.equal(page.source, 'live')
  assert.equal(requested.length, discoverShelves.length)
  assert.deepEqual(page.shelves.map(shelf => shelf.id), discoverShelves.map(shelf => shelf.id))
  assert.equal(page.shelves[0]?.ranked, true)
  assert.equal(page.shelves[0]?.titles.length, 10)
  assert.deepEqual(page.shelves.find(shelf => shelf.id === 'new')?.titles.map(item => item.id), ['7', '8'])
  // Shelves keep part of the month's budget free for search and episodes.
  assert.ok(limits.every(limit => limit === 800))
  // Slow-moving shelves are cached longer than daily ones.
  const expiry = (id: string) => saved.find(row => row.key === 'browse:shelf:' + id)!.expiresAt.getTime()
  assert.ok(expiry('genre-comedy') - expiry('top10') > 24 * 60 * 60 * 1000)
})

test('answers from expired shelves at once and refreshes them behind the scenes', async (t) => {
  const key = env.streamingAvailabilityKey
  env.streamingAvailabilityKey = 'fixture'
  t.after(() => { env.streamingAvailabilityKey = key })
  const old = { id: 'old', title: 'Old', kind: 'movie', year: null, runtime: null, overview: '', genres: [], poster: null, backdrop: null,
    offers: [{ provider: 'prime', access: 'subscription', url: 'https://www.primevideo.com/detail/OLD' }] }
  const refreshed: string[] = []
  stubPrisma(t, prisma.streamingCatalogPage, {
    findUnique: async () => ({ expiresAt: new Date(Date.now() - 1000), payload: JSON.stringify({ titles: [old], next: null }) }),
    upsert: async ({ create }: { create: { key: string } }) => { refreshed.push(create.key); return {} },
  })
  stubPrisma(t, prisma, { $executeRaw: async () => 1 })
  t.mock.method(globalThis, 'fetch', async () => Response.json({ shows: [show('1')], hasMore: false }))

  const page = await streamingDiscover()
  assert.equal(page.source, 'cached')
  assert.ok(page.shelves.every(shelf => shelf.titles[0]?.id === 'old'))
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(refreshed.length, discoverShelves.length)
})

test('serves cached shelves without spending calls', async (t) => {
  stubPrisma(t, prisma.streamingCatalogPage, {
    findUnique: async () => ({ expiresAt: new Date(Date.now() + 60_000), payload: JSON.stringify({ titles: [], next: null }) }),
  })
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('no network expected') })
  const page = await streamingDiscover()
  assert.equal(page.source, 'cached')
  assert.equal(page.shelves.length, 0)
  assert.equal(fetch.mock.callCount(), 0)
})
