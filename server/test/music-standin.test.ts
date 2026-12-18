/**
 * When YouTube refuses a video on one device, the replacement that device
 * found is played by the whole room — never by that device alone, which is how
 * one phone ended up on a different video from everybody else.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { enter, makeRoom, makeUser, next, silence, startServer } from './harness.js'

type State = { seq: number; position: number; track: { id: string; ref: string; duration: number | null } | null }

const ORIGINAL = 'aaaaaaaaaaa'
const REPLACEMENT = 'bbbbbbbbbbb'

test('music: a replacement upload moves everyone, at the same moment in the song', async () => {
  const server = await startServer()
  try {
    const host = await makeUser(server.base, 'StandinHost')
    const friend = await makeUser(server.base, 'StandinFriend')
    const room = await makeRoom(server.base, host, friend)
    const a = await enter(server.base, host, room.id)
    const b = await enter(server.base, friend, room.id)
    for (const socket of [a, b]) {
      const opened = next(socket, 'music:state')
      socket.emit('music:open', { roomId: room.id })
      await opened
    }

    const loaded = next<State>(b, 'music:state')
    a.emit('music:playnow', {
      roomId: room.id,
      track: { source: 'youtube', ref: ORIGINAL, title: 'Song', artist: 'Band', duration: 200 },
    })
    const before = await loaded
    await new Promise((resolve) => setTimeout(resolve, 400))

    /* The friend's phone could not play it and found another upload. */
    const swapped = next<State>(a, 'music:state')
    b.emit('music:standin', { roomId: room.id, from: ORIGINAL, ref: REPLACEMENT, duration: 201 })
    const after = await swapped

    assert.equal(after.track?.ref, REPLACEMENT, 'the host moves too')
    assert.equal(after.track?.id, before.track?.id, 'same song, same place in the queue')
    assert.equal(after.track?.duration, 201)
    assert.ok(after.seq > before.seq)
    assert.ok(after.position >= 0.3, 'carries on where the song was, not from the top')

    /* A late report about an upload that is no longer playing changes nothing. */
    const quiet = silence(a, 'music:state')
    b.emit('music:standin', { roomId: room.id, from: ORIGINAL, ref: 'ccccccccccc', duration: 200 })
    assert.equal(await quiet, true)

    /* Nor does anything that is not a YouTube video id. */
    const quiet2 = silence(a, 'music:state')
    b.emit('music:standin', { roomId: room.id, from: REPLACEMENT, ref: 'https://evil.example/x', duration: 200 })
    assert.equal(await quiet2, true)

    a.disconnect()
    b.disconnect()
  } finally {
    await server.stop()
  }
})
