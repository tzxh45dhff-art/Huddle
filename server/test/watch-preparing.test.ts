import assert from 'node:assert/strict'
import { test } from 'node:test'

import * as watch from '../src/services/watch.service.js'

const user = { id: 'u1', name: 'Test' }
const film = (preparing: boolean): watch.WatchItem => ({
  id: 'i1',
  source: 'file',
  ref: '/uploads/film.mp4',
  title: 'Film',
  duration: 600,
  thumbnail: null,
  ...(preparing ? { preparing: true } : {}),
})

test('a film still being packaged cannot be played, paused or scrubbed', () => {
  const room = 'prep-hold'
  watch.apply(room, user, { action: 'load', item: film(true) })
  const before = watch.snapshot(room)
  watch.apply(room, user, { action: 'pause', position: 40 })
  watch.apply(room, user, { action: 'seek', position: 300 })
  watch.apply(room, user, { action: 'rate', rate: 2 })
  const after = watch.snapshot(room)
  assert.equal(after.position, before.position)
  assert.equal(after.rate, before.rate)
  assert.equal(after.playing, false, 'the room clock stands still while there is nothing to watch')
  watch.dropRoom(room)
})

test('when packaging finishes the film starts from the beginning on the new copy', async () => {
  const room = 'prep-upgrade'
  watch.apply(room, user, { action: 'load', item: film(true) })
  await new Promise((resolve) => setTimeout(resolve, 60))
  const state = watch.apply(room, user, { action: 'upgrade', ref: 'https://cdn.example/master.m3u8', subtitles: [] })
  assert.equal(state.item?.preparing, false)
  assert.equal(state.item?.ref, 'https://cdn.example/master.m3u8')
  assert.ok(state.position < 0.5, 'does not jump ahead by however long the room waited')
  assert.equal(state.playing, true, 'starts by itself once it is ready')
  watch.dropRoom(room)
})

test('choosing not to wait releases the original upload from the start', () => {
  const room = 'prep-release'
  watch.apply(room, user, { action: 'load', item: film(true) })
  const state = watch.apply(room, user, { action: 'release' })
  assert.equal(state.item?.preparing, false)
  assert.equal(state.item?.ref, '/uploads/film.mp4')
  assert.equal(state.playing, true)
  watch.dropRoom(room)
})

test('when one person leaves, the film pauses for the others, who can carry on', async () => {
  const room = 'leave-pauses'
  watch.addViewer(room, 'sock-a', 'a', 'Asha')
  watch.addViewer(room, 'sock-b', 'b', 'Bram')
  watch.apply(room, user, { action: 'load', item: { ...film(false), duration: 600 } })
  await new Promise((resolve) => setTimeout(resolve, 1100))
  const before = watch.snapshot(room)

  assert.equal(watch.removeViewer(room, 'sock-a'), 1)
  const after = watch.snapshot(room)
  assert.equal(after.playing, false)
  assert.ok(after.position >= 1, 'stopped where it had got to, not back at the start')
  assert.ok(after.seq > before.seq, 'the people still here will accept it')
  assert.deepEqual(after.by, { id: 'a', name: 'Asha', action: 'pause' })

  const resumed = watch.apply(room, { id: 'b', name: 'Bram' }, { action: 'play' })
  assert.equal(resumed.playing, true)
  watch.dropRoom(room)
})
