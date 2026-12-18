import { randomUUID } from 'node:crypto'

import type { Server, Socket } from 'socket.io'
import { z } from 'zod'

import * as libraryModel from '../models/library.model.js'
import * as trackModel from '../models/track.model.js'
import * as music from '../services/music.service.js'
import { assertMembership } from '../services/room.service.js'
import { socketUser } from './presence.gateway.js'

/**
 * Synchronised listening, and the singalong on top of it.
 *
 * Rides the presence socket like every other gateway. Two separate things live
 * here because they are two halves of one feature: the room agreeing on where
 * the song is, and the room hearing each other sing over it.
 *
 * The voices themselves never touch this server. Singalong is peer-to-peer,
 * so all that passes through here is the offer/answer/candidate handshake and
 * the fact of who has a microphone open — the audio goes directly between
 * browsers, which is what keeps it as close to live as the network allows.
 */

const stageRoom = (roomId: string) => `music:${roomId}`

/** A song picked to play right now without joining the queue. */
const playNowBody = z.object({
  source: z.enum(music.MUSIC_SOURCES),
  ref: z.string().trim().min(1).max(600),
  title: z.string().trim().min(1).max(300),
  artist: z.string().trim().max(200).nullable().optional(),
  album: z.string().trim().max(200).nullable().optional(),
  artwork: z.string().trim().max(600).nullable().optional(),
  duration: z.number().int().positive().nullable().optional(),
})

/** Ids of songs that never had a queue row; the prefix keeps them from ever matching one. */
const LOOSE_PREFIX = 'now-'

function toTrack(row: {
  id: string
  source: string
  ref: string
  title: string
  artist: string | null
  album: string | null
  artwork: string | null
  duration: number | null
}): music.Track {
  return {
    id: row.id,
    source: row.source as music.MusicSource,
    ref: row.ref,
    title: row.title,
    artist: row.artist,
    album: row.album,
    artwork: row.artwork,
    duration: row.duration,
  }
}

function roomIdFrom(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = (raw as { roomId?: unknown }).roomId
  return typeof value === 'string' ? value : null
}

function numberFrom(raw: unknown, key: string): number | undefined {
  const value = (raw as Record<string, unknown>)[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** Set once the gateway is attached, so REST work can reach the room too. */
let musicIo: Server | null = null

/**
 * Tell the room its playlists changed.
 *
 * Unlike the queue, which the client announces after its own REST call, an
 * import keeps adding songs long after the request that started it has
 * answered — so the server has to be the one to say so.
 */
export function announcePlaylists(roomId: string) {
  musicIo?.to(roomId).emit('music:playlists', { roomId })
}

export function attachMusicGateway(io: Server) {
  musicIo = io
  io.on('connection', (socket: Socket) => {
    const state = socketUser(socket)
    if (!state) return

    const self = { id: state.userId, name: state.name }

    const staged = new Set<string>()
    const opening = new Set<string>()
    const closePending = new Set<string>()
    const verified = new Set<string>()

    /* Checked against the database, not `socket.rooms` — the presence join is
       async, so a client that walks in and immediately opens the page would
       otherwise have every event silently dropped. */
    const may = async (roomId: string | null): Promise<boolean> => {
      if (!roomId) return false
      if (verified.has(roomId)) return true
      try {
        await assertMembership(self.id, roomId)
        verified.add(roomId)
        return true
      } catch {
        return false
      }
    }

    const pushState = (roomId: string) => {
      io.to(stageRoom(roomId)).emit('music:state', music.snapshot(roomId))
    }

    const pushQueue = async (roomId: string) => {
      io.to(roomId).emit('music:queue', { roomId, items: await trackModel.listTracks(roomId) })
    }

    const pushListeners = (roomId: string) => {
      const { listeners } = music.snapshot(roomId)
      /* The whole room, not just the page — the hub shows a live badge on the
         Listen button for people who haven't come in yet. */
      io.to(roomId).emit('music:listeners', { roomId, listeners })
    }

    socket.on('music:ping', (raw: unknown) => {
      const sent = numberFrom(raw ?? {}, 'sent')
      socket.emit('music:pong', { sent, serverTime: Date.now() })
    })

    const leaveStage = (roomId: string) => {
      if (!staged.has(roomId)) return
      staged.delete(roomId)
      void socket.leave(stageRoom(roomId))
      music.removeListener(roomId, socket.id)
      /* Tell the room the microphone is gone as well as the person. */
      socket.to(stageRoom(roomId)).emit('music:singalong-left', { roomId, socketId: socket.id })
      pushListeners(roomId)
      pushState(roomId)
    }

    socket.on('music:open', async (raw: unknown) => {
      const roomId = roomIdFrom(raw)
      if (!roomId || staged.has(roomId) || opening.has(roomId)) return
      if (!(await may(roomId))) return

      opening.add(roomId)
      try {
        await socket.join(stageRoom(roomId))
        staged.add(roomId)
      } finally {
        opening.delete(roomId)
      }

      /* A close raced ahead of the join — honour it rather than leave a ghost. */
      if (closePending.delete(roomId)) {
        leaveStage(roomId)
        return
      }

      const first = music.addListener(roomId, socket.id, self.id, self.name) === 1
      if (first) {
        socket.to(roomId).emit('music:invite', { roomId, by: { id: self.id, name: self.name } })
      }

      socket.emit('music:state', music.apply(roomId, self, { action: 'open' }))
      await pushQueue(roomId)
      pushListeners(roomId)
    })

    socket.on('music:close', (raw: unknown) => {
      const roomId = roomIdFrom(raw)
      if (!roomId) return
      if (opening.has(roomId)) {
        closePending.add(roomId)
        return
      }
      leaveStage(roomId)
    })

    socket.on('music:sync-request', async (raw: unknown) => {
      const roomId = roomIdFrom(raw)
      if (!(await may(roomId)) || !roomId) return
      socket.emit('music:state', music.snapshot(roomId))
      socket.emit('music:queue', { roomId, items: await trackModel.listTracks(roomId) })
    })

    /** The queue changed over REST; everyone else only learns of it here. */
    socket.on('music:queue-sync', async (raw: unknown) => {
      const roomId = roomIdFrom(raw)
      if (!(await may(roomId)) || !roomId) return
      await pushQueue(roomId)
    })

    /** A playlist changed over REST; same reason as the queue above. */
    socket.on('music:playlists-sync', async (raw: unknown) => {
      const roomId = roomIdFrom(raw)
      if (!(await may(roomId)) || !roomId) return
      socket.to(roomId).emit('music:playlists', { roomId })
    })

    socket.on('music:control', (raw: unknown) => {
      const roomId = roomIdFrom(raw)
      if (!roomId || !staged.has(roomId)) return

      const body = (raw ?? {}) as Record<string, unknown>

      let control: music.MusicControl | null = null
      switch (body.action) {
        case 'play':
          control = { action: 'play', position: numberFrom(body, 'position') }
          break
        case 'pause':
          control = { action: 'pause', position: numberFrom(body, 'position') }
          break
        case 'seek': {
          const position = numberFrom(body, 'position')
          if (position === undefined) return
          control = { action: 'seek', position }
          break
        }
        case 'loop': {
          const mode = body.mode as music.LoopMode
          if (!music.LOOP_MODES.includes(mode)) return
          control = { action: 'loop', mode }
          break
        }
        default:
          return
      }

      io.to(stageRoom(roomId)).emit('music:state', music.apply(roomId, self, control))
    })

    /** Put a specific track on, now. */
    socket.on('music:load', async (raw: unknown) => {
      const roomId = roomIdFrom(raw)
      if (!roomId || !staged.has(roomId)) return

      const trackId = (raw as { trackId?: unknown }).trackId
      if (typeof trackId !== 'string') return

      const row = await trackModel.findTrack(roomId, trackId)
      if (!row) return

      const previous = music.snapshot(roomId).track?.id ?? null
      io.to(stageRoom(roomId)).emit(
        'music:state',
        music.apply(roomId, self, { action: 'load', track: toTrack(row) }),
      )
      /* Choosing a song from the queue skips what sat ahead of it. */
      await trackModel.retirePlayed(roomId, previous, row.id)
      await libraryModel.notePlayed(roomId, row)
      await pushQueue(roomId)
    })

    /**
     * Play a song now that nobody added to the queue.
     *
     * Home's recents and suggestions, search results and saved songs all go
     * through here. The queue is only what people lined up on purpose, so the
     * song plays on its own and the queue stays exactly as it was — apart from
     * the one it replaces, which has been heard by now.
     */
    socket.on('music:playnow', async (raw: unknown) => {
      const roomId = roomIdFrom(raw)
      if (!roomId || !staged.has(roomId)) return

      const parsed = playNowBody.safeParse((raw as { track?: unknown }).track)
      if (!parsed.success) return
      const picked = parsed.data

      const previous = music.snapshot(roomId).track?.id ?? null
      const track = toTrack({
        id: `${LOOSE_PREFIX}${randomUUID()}`,
        source: picked.source,
        ref: picked.ref,
        title: picked.title,
        artist: picked.artist ?? null,
        album: picked.album ?? null,
        artwork: picked.artwork ?? null,
        duration: picked.duration ?? null,
      })
      io.to(stageRoom(roomId)).emit('music:state', music.apply(roomId, self, { action: 'load', track }))
      await trackModel.retirePlayed(roomId, previous, null)
      await libraryModel.notePlayed(roomId, track)
      await pushQueue(roomId)
    })

    /**
     * Another upload of the song that is on, found by a device YouTube would
     * not play the first one on.
     *
     * Applied for everyone, not kept on that device. Kept locally, the room
     * split: one phone played a different video — another edit, a live take,
     * a longer intro — while the rest played the original, so it sounded out
     * of step or simply like a different song. `from` must still be what is
     * playing, so a late report about a song already gone changes nothing.
     */
    socket.on('music:standin', (raw: unknown) => {
      const roomId = roomIdFrom(raw)
      if (!roomId || !staged.has(roomId)) return

      const body = (raw ?? {}) as Record<string, unknown>
      const videoId = /^[A-Za-z0-9_-]{11}$/
      if (typeof body.from !== 'string' || typeof body.ref !== 'string') return
      if (!videoId.test(body.from) || !videoId.test(body.ref) || body.from === body.ref) return

      const current = music.snapshot(roomId).track
      if (!current || current.source !== 'youtube' || current.ref !== body.from) return

      const duration = numberFrom(body, 'duration')
      io.to(stageRoom(roomId)).emit(
        'music:state',
        music.apply(roomId, self, {
          action: 'swap',
          ref: body.ref,
          duration: duration !== undefined && duration > 0 ? Math.round(duration) : null,
        }),
      )
    })

    /**
     * A duration the client discovered on load.
     *
     * Only the browser that decoded the file knows how long it is, and without
     * it the scrubber has no scale and the queue shows no running time. Stored
     * once, then it is known for everyone.
     */
    socket.on('music:duration', async (raw: unknown) => {
      const roomId = roomIdFrom(raw)
      if (!roomId || !staged.has(roomId)) return

      const body = (raw ?? {}) as Record<string, unknown>
      const trackId = body.trackId
      const duration = numberFrom(body, 'duration')
      if (typeof trackId !== 'string' || duration === undefined || duration <= 0) return

      music.noteDuration(roomId, trackId, Math.round(duration))
      await trackModel.setTrackDuration(roomId, trackId, Math.round(duration))
      await pushQueue(roomId)
    })

    /** Step through the queue. `seq` stamps which track it was, so five clients
        firing at the end of a song still only advance once. */
    const step = async (raw: unknown, direction: 'next' | 'previous') => {
      const roomId = roomIdFrom(raw)
      if (!roomId || !staged.has(roomId)) return

      const seq = numberFrom((raw ?? {}) as Record<string, unknown>, 'seq')
      const current = music.snapshot(roomId)
      if (seq !== undefined && seq !== current.seq) return

      /* There is no history to step back into — the queue is only what is
         coming — so "previous" starts this song again, as it does on a phone. */
      if (direction === 'previous') {
        if (current.track) io.to(stageRoom(roomId)).emit('music:state', music.apply(roomId, self, { action: 'replay' }))
        return
      }

      const row = await trackModel.nextTrack(roomId, current.track?.id ?? null)

      /* Running off the end stops the room rather than looping it. */
      io.to(stageRoom(roomId)).emit(
        'music:state',
        music.apply(roomId, self, { action: 'advance', track: row ? toTrack(row) : null }),
      )
      /* Whatever just finished is no longer coming up. */
      await trackModel.retirePlayed(roomId, current.track?.id ?? null, row?.id ?? null)
      if (row) await libraryModel.notePlayed(roomId, row)
      await pushQueue(roomId)
    }

    /* A song that ends on its own loops if the room asked for it; only skipping moves on regardless. */
    socket.on('music:ended', (raw: unknown) => {
      const roomId = roomIdFrom(raw)
      if (!roomId || !staged.has(roomId)) return
      const seq = numberFrom((raw ?? {}) as Record<string, unknown>, 'seq')
      const current = music.snapshot(roomId)
      if (seq !== undefined && seq !== current.seq) return
      if (current.loop !== 'off' && current.track) {
        io.to(stageRoom(roomId)).emit('music:state', music.apply(roomId, self, { action: 'replay' }))
        return
      }
      void step(raw, 'next')
    })
    socket.on('music:next', (raw: unknown) => void step(raw, 'next'))
    socket.on('music:previous', (raw: unknown) => void step(raw, 'previous'))

    /*
     * Singalong.
     *
     * Announcing a microphone is what starts the mesh: everyone already
     * singing is told to offer a connection to the newcomer, and the audio
     * itself then flows browser-to-browser. Recording is announced the same
     * way for a different reason — so nobody's voice is captured without the
     * room being able to see that it is happening.
     */
    socket.on('music:singalong', (raw: unknown) => {
      const roomId = roomIdFrom(raw)
      if (!roomId || !staged.has(roomId)) return

      const singing = Boolean((raw as { singing?: unknown }).singing)
      music.setSinging(roomId, socket.id, singing)

      if (singing) {
        socket.to(stageRoom(roomId)).emit('music:singalong-joined', {
          roomId,
          socketId: socket.id,
          user: self,
        })
      } else {
        socket.to(stageRoom(roomId)).emit('music:singalong-left', { roomId, socketId: socket.id })
      }

      pushListeners(roomId)
      io.to(stageRoom(roomId)).emit('music:state', music.apply(roomId, self, { action: 'singalong' }))
    })

    socket.on('music:recording', (raw: unknown) => {
      const roomId = roomIdFrom(raw)
      if (!roomId || !staged.has(roomId)) return
      music.setRecording(roomId, socket.id, Boolean((raw as { recording?: unknown }).recording))
      pushListeners(roomId)
    })

    /* Signalling passthrough. The server never inspects these beyond checking
       the sender is on the page — the payloads are SDP and ICE candidates,
       which mean nothing to it. */
    for (const event of ['music:offer', 'music:answer', 'music:candidate'] as const) {
      socket.on(event, (raw: unknown) => {
        const roomId = roomIdFrom(raw)
        if (!roomId || !staged.has(roomId)) return
        const to = (raw as { to?: unknown }).to
        if (typeof to !== 'string') return
        io.to(to).emit(event, { ...(raw as object), from: socket.id, user: self })
      })
    }

    socket.on('disconnecting', () => {
      for (const roomId of music.dropSocket(socket.id)) {
        const snapshot = music.snapshot(roomId)
        io.to(roomId).emit('music:listeners', { roomId, listeners: snapshot.listeners })
        io.to(stageRoom(roomId)).emit('music:singalong-left', { roomId, socketId: socket.id })
        io.to(stageRoom(roomId)).emit('music:state', snapshot)
      }
      staged.clear()
    })
  })
}
