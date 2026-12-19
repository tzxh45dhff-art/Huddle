/**
 * The queue is what is coming up. Songs leave it once they have played, and
 * "play next" puts something directly behind what is on.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { api, enter, makeRoom, makeUser, next, startServer } from './harness.js'

type Item = { id: string; title: string }
const song = (title: string, extra: object = {}) => ({
  source: 'youtube', ref: `ref-${title}`, title, artist: 'Test', album: null, artwork: null, duration: 200, ...extra,
})

test('music: played songs leave the queue, and play next goes behind the current one', async () => {
  const server = await startServer()
  try {
    const host = await makeUser(server.base, 'QueueHost')
    const room = await makeRoom(server.base, host)
    const socket = await enter(server.base, host, room.id)
    const opened = next(socket, 'music:state')
    socket.emit('music:open', { roomId: room.id })
    await opened

    const ids: Record<string, string> = {}
    for (const title of ['A', 'B', 'C', 'D']) {
      const added = await api<{ item: Item }>(server.base, host, `/rooms/${room.id}/music/queue`, { body: song(title) })
      ids[title] = added.item.id
    }

    /* Put A on, then ask for "play next" on E: it lands right behind A, ahead of B. */
    const playing = next(socket, 'music:state')
    socket.emit('music:load', { roomId: room.id, trackId: ids.A })
    await playing
    const withNext = await api<{ items: Item[] }>(server.base, host, `/rooms/${room.id}/music/queue`, {
      body: song('E', { next: true }),
    })
    assert.deepEqual(withNext.items.map((i) => i.title), ['A', 'E', 'B', 'C', 'D'])

    /* A finishes: it is gone, E is on. */
    /* The new state goes out first and the trimmed queue after it, so wait
       for the queue — reading it on the state alone races the trim. */
    const moved = next(socket, 'music:state')
    const trimmed = next(socket, 'music:queue')
    socket.emit('music:next', { roomId: room.id })
    const state = await moved as { track: { title: string } }
    assert.equal(state.track.title, 'E')
    await trimmed
    const queue = await api<{ items: Item[] }>(server.base, host, `/rooms/${room.id}/music/queue`)
    assert.deepEqual(queue.items.map((i) => i.title), ['E', 'B', 'C', 'D'])

    /* Picking D out of the queue skips B and C, which were ahead of it. */
    const picked = next(socket, 'music:queue')
    socket.emit('music:load', { roomId: room.id, trackId: ids.D })
    await picked
    const after = await api<{ items: Item[] }>(server.base, host, `/rooms/${room.id}/music/queue`)
    assert.deepEqual(after.items.map((i) => i.title), ['D'])

    /* The last one ends: nothing is left, and nothing is added on its own. */
    const ended = next(socket, 'music:queue')
    socket.emit('music:next', { roomId: room.id })
    await ended
    const empty = await api<{ items: Item[] }>(server.base, host, `/rooms/${room.id}/music/queue`)
    assert.deepEqual(empty.items, [])
    socket.disconnect()
  } finally {
    await server.stop()
  }
})

test('music: with nothing playing, play next goes to the front', async () => {
  const server = await startServer()
  try {
    const host = await makeUser(server.base, 'QueueFront')
    const room = await makeRoom(server.base, host)
    for (const title of ['A', 'B']) {
      await api(server.base, host, `/rooms/${room.id}/music/queue`, { body: song(title) })
    }
    const result = await api<{ items: Item[] }>(server.base, host, `/rooms/${room.id}/music/queue`, {
      body: song('Z', { next: true }),
    })
    assert.deepEqual(result.items.map((i) => i.title), ['Z', 'A', 'B'])
  } finally {
    await server.stop()
  }
})
