/**
 * Looping: the room's setting, applied by the server when a song ends — once
 * more, or for as long as it stays on — without moving anyone's playback just
 * by being switched.
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { apply, dropRoom, snapshot, type Track } from '../src/services/music.service.js'

const me = { id: 'u1', name: 'Aditi' }
const song = (id: string): Track => ({ id, source: 'file', ref: `/uploads/${id}.mp3`, title: id, artist: null, album: null, artwork: null, duration: 200 })

describe('music loop', () => {
  it('is off to begin with, and switching it moves nobody’s playback', () => {
    const room = 'loop-1'
    dropRoom(room)
    apply(room, me, { action: 'load', track: song('a') })
    const before = snapshot(room)
    assert.equal(before.loop, 'off')
    const after = apply(room, me, { action: 'loop', mode: 'always' })
    assert.equal(after.loop, 'always')
    assert.equal(after.seq, before.seq, 'an end-of-song report stamped just before still counts')
  })

  it('loop once plays the song one more time, then switches itself off', () => {
    const room = 'loop-2'
    dropRoom(room)
    apply(room, me, { action: 'load', track: song('a'), position: 150 })
    apply(room, me, { action: 'loop', mode: 'once' })
    const replay = apply(room, me, { action: 'replay' })
    assert.equal(replay.track?.id, 'a')
    assert.ok(replay.position < 1, 'back to the start')
    assert.equal(replay.playing, true)
    assert.equal(replay.loop, 'off')
  })

  it('loop forever keeps going, and a new song keeps it on', () => {
    const room = 'loop-3'
    dropRoom(room)
    apply(room, me, { action: 'load', track: song('a') })
    apply(room, me, { action: 'loop', mode: 'always' })
    assert.equal(apply(room, me, { action: 'replay' }).loop, 'always')
    assert.equal(apply(room, me, { action: 'replay' }).loop, 'always')
    assert.equal(apply(room, me, { action: 'advance', track: song('b') }).loop, 'always')
  })

  it('“once more” belongs to the song that was on — skipping clears it', () => {
    const room = 'loop-4'
    dropRoom(room)
    apply(room, me, { action: 'load', track: song('a') })
    apply(room, me, { action: 'loop', mode: 'once' })
    assert.equal(apply(room, me, { action: 'advance', track: song('b') }).loop, 'off')
  })
})
