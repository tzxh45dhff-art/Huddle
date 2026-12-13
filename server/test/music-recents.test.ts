/**
 * Recents are what the room has played, kept on their own. The queue is only
 * what people lined up, so playing a song from Home must not touch it.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { api, enter, makeRoom, makeUser, next, startServer } from './harness.js'

type Item = { id: string; title: string }
const song = (title: string) => ({
  source: 'youtube', ref: `ref-${title}`, title, artist: 'Test', album: null, artwork: null, duration: 200,
})

test('music: play-now leaves the queue alone, and what played is kept in recents', async () => {
  const server = await startServer()
  try {
    const host = await makeUser(server.base, 'RecentsHost')
    const room = await makeRoom(server.base, host)
    const socket = await enter(server.base, host, room.id)
    const opened = next(socket, 'music:state')
    socket.emit('music:open', { roomId: room.id })
    await opened

    const ids: Record<string, string> = {}
    for (const title of ['A', 'B', 'C']) {
      const added = await api<{ item: Item }>(server.base, host, `/rooms/${room.id}/music/queue`, { body: song(title) })
      ids[title] = added.item.id
    }

    /* The note of what played is written just after the song starts, so let it land. */
    const settle = () => new Promise((resolve) => setTimeout(resolve, 150))

    /* A plays out of the queue. */
    const first = next(socket, 'music:state')
    socket.emit('music:load', { roomId: room.id, trackId: ids.A })
    await first
    await settle()

    /* X is picked from Home: it plays, B and C stay lined up, A (replaced) goes. */
    const picked = next(socket, 'music:state')
    socket.emit('music:playnow', { roomId: room.id, track: song('X') })
    const state = (await picked) as { track: { title: string; id: string } }
    await settle()
    assert.equal(state.track.title, 'X')
    const queue = await api<{ items: Item[] }>(server.base, host, `/rooms/${room.id}/music/queue`)
    assert.deepEqual(queue.items.map((i) => i.title), ['B', 'C'])

    /* When X ends, the queue carries on from its first song. */
    const advanced = next(socket, 'music:state')
    socket.emit('music:next', { roomId: room.id })
    assert.equal(((await advanced) as { track: { title: string } }).track.title, 'B')
    await settle()

    /* Recents hold everything that played — including songs long gone from the queue. */
    const { history } = await api<{ history: { title: string }[] }>(server.base, host, `/rooms/${room.id}/music/suggestions`)
    assert.deepEqual(history.map((h) => h.title), ['B', 'X', 'A'])

    /* Hearing one again moves it to the top rather than listing it twice. */
    const again = next(socket, 'music:state')
    socket.emit('music:playnow', { roomId: room.id, track: song('A') })
    await again
    await settle()
    const after = await api<{ history: { title: string }[] }>(server.base, host, `/rooms/${room.id}/music/suggestions`)
    assert.deepEqual(after.history.map((h) => h.title), ['A', 'B', 'X'])
    socket.disconnect()
  } finally {
    await server.stop()
  }
})

test('music: a bad play-now payload does nothing', async () => {
  const server = await startServer()
  try {
    const host = await makeUser(server.base, 'RecentsBad')
    const room = await makeRoom(server.base, host)
    const socket = await enter(server.base, host, room.id)
    const opened = next(socket, 'music:state')
    socket.emit('music:open', { roomId: room.id })
    await opened
    socket.emit('music:playnow', { roomId: room.id, track: { source: 'nope', ref: '', title: '' } })
    await new Promise((r) => setTimeout(r, 300))
    const { history } = await api<{ history: unknown[] }>(server.base, host, `/rooms/${room.id}/music/suggestions`)
    assert.deepEqual(history, [])
    socket.disconnect()
  } finally {
    await server.stop()
  }
})
