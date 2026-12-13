import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import * as musicApi from '@/features/music/api'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { MusicContext, type MusicContextValue } from '@/features/music/MusicContext'
import { TrackPlayer } from '@/features/music/players/TrackPlayer'
import { YouTubeTrackPlayer } from '@/features/music/players/YouTubeTrackPlayer'
import type { AudioHandle, QueuedTrack } from '@/features/music/types'
import { useMusicSession } from '@/features/music/useMusicSession'
import { useSingalong } from '@/features/music/useSingalong'
import { useDriftCorrection, type DriftTuning } from '@/features/sync/useDriftCorrection'
import { usePlaybackKeeper } from '@/features/sync/usePlaybackKeeper'

/** Personal, and remembered between sessions. */
const VOLUME_KEY = 'syncroom.musicVolume'

/**
 * How tightly to hold a song, as against a film.
 *
 * Every number here is tighter than the film's, and they are tighter for
 * reasons that pull against each other:
 *
 * `nudge` is 2% where video runs 5%. Pitch is preserved either way, but a
 * tempo shift is easier to feel than a frame shift, and 3% is where the
 * original comment here reckoned a song starts sounding like a different one.
 * Two is comfortably under that.
 *
 * `hard` is 0.7s where video allows 1.2, and it can be — because a seek in an
 * already-decoded file is close to free, where a seek in video is a rebuffer.
 * That matters more than it looks: a gentler nudge closes a gap more slowly,
 * so without pulling the ceiling down as well, a room could sit most of a
 * second apart for the best part of a minute while the rate quietly caught up.
 * The cheap seek is what pays for the gentle nudge.
 *
 * `hardCoarse` stays wide because it is YouTube, where a seek is a refetched
 * segment heard as a click, and none of the above applies. Wide — but no
 * longer the four seconds it was, which is a different bar of the song.
 */
const MUSIC_DRIFT: DriftTuning = { hard: 0.7, hardCoarse: 2.5, soft: 0.25, nudge: 0.02 }

/**
 * Owns the room's music, above every screen that shows it.
 *
 * The player elements are mounted here, not in the page. That is the whole
 * point: leaving the record view has to leave the music playing, and the
 * floating dock is the same audio seen small rather than a second copy of it.
 *
 * Mounted for as long as you are in a room, in the same spirit as chat and the
 * call — a feature you can walk away from and come back to cannot be owned by
 * the thing you walked away from.
 */
const STAND_IN_KEY = 'huddle.music.standIns'

export function MusicProvider({
  roomId,
  /** False while the watch stage is up — see `paused` below. */
  enabled,
  children,
}: {
  roomId: string | null
  enabled: boolean
  children: React.ReactNode
}) {
  const { snapshot, queue, setQueue, connected, clockReady, targetPosition, send } = useMusicSession(
    roomId,
    Boolean(roomId) && enabled,
  )

  const [handle, setHandle] = useState<AudioHandle | null>(null)
  const [analyserSource, setAnalyserSource] = useState<MediaElementAudioSourceNode | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [position, setPosition] = useState(0)
  const [duration, setDuration] = useState(0)
  const [pendingPlayId, setPendingPlayId] = useState<string | null>(null)
  const [canSearch, setCanSearch] = useState(false)

  const [volume, setVolume] = useState(() => {
    try {
      const stored = Number(localStorage.getItem(VOLUME_KEY))
      return Number.isFinite(stored) && stored > 0 ? Math.min(1, stored) : 0.8
    } catch {
      return 0.8
    }
  })

  const track = snapshot?.track ?? null

  const singalong = useSingalong({
    roomId,
    enabled: Boolean(roomId) && enabled,
    musicSource: analyserSource,
  })

  useEffect(() => {
    if (!roomId) return
    musicApi
      .fetchCapabilities(roomId)
      .then((caps) => setCanSearch(caps.search))
      .catch(() => setCanSearch(false))
  }, [roomId])

  useEffect(() => {
    if (!roomId) return
    musicApi.fetchQueue(roomId).then(setQueue).catch(() => undefined)
  }, [roomId, setQueue])

  useEffect(() => {
    setError(null)
  }, [track?.id])


  useEffect(() => {
    setAnalyserSource(handle?.getAnalyserSource() ?? null)
  }, [handle])

  /*
   * Follow the room and keep following it — the same keeper as the film. No
   * "tap to join": if the browser will not start sound before a touch, the
   * song plays muted and in step, and comes up at the first touch anywhere.
   * Paused when the watch stage takes over (`enabled`), so two soundtracks
   * never play at once.
   */
  const keeper = usePlaybackKeeper({
    handle,
    playing: (snapshot?.playing ?? false) && enabled,
    /* Only a real pause lines the song up — not the film taking over. */
    position: snapshot && !snapshot.playing ? snapshot.position : null,
    seq: snapshot?.seq ?? -1,
    clockReady,
    targetPosition,
    enabled: Boolean(roomId),
    tolerance: track?.source === 'youtube' ? 1 : 0.35,
  })

  /*
   * Drift correction — the same engine the film uses.
   *
   * This used to be its own loop: seek only, and only once the room was
   * already 1.5 seconds out (four, on YouTube), checked every five seconds.
   * That is up to four seconds of daylight between two people listening to
   * the same song, which is a different bar of it — and the reason a room
   * could be watching in step and listening plainly apart.
   *
   * The premise behind seeking-only was that speed cannot be touched because
   * "a song played 3% fast is audibly a different song". True at three
   * percent; not true at two, because `preservesPitch` time-stretches instead
   * of transposing. Handing this the shared loop buys the whole apparatus the
   * film already had — a cooldown after every correction, a measured estimate
   * of what a seek costs so the next one aims past it, and standing down
   * during a buffer — none of which the five-second timer had.
   */
  useDriftCorrection({
    handle,
    playing: (snapshot?.playing ?? false) && enabled,
    seq: snapshot?.seq ?? -1,
    targetPosition,
    enabled: clockReady,
    tuning: MUSIC_DRIFT,
  })

  useEffect(() => {
    const tick = () => {
      if (handle) {
        setPosition(handle.getPosition())
        setDuration(handle.getDuration() || track?.duration || 0)
      } else if (snapshot) {
        setPosition(targetPosition())
        setDuration(track?.duration ?? 0)
      }
    }
    tick()
    const timer = setInterval(tick, 250)
    return () => clearInterval(timer)
  }, [handle, snapshot, targetPosition, track?.duration])

  useEffect(() => {
    handle?.setVolume(volume)
    try {
      localStorage.setItem(VOLUME_KEY, String(volume))
    } catch {
      /* Private browsing can refuse storage; the volume still applies. */
    }
  }, [volume, handle])

  /*
   * Stop when the room starts watching something — through the keeper above,
   * which treats "the stage is up" as the room being paused. Two soundtracks
   * at once is never what anyone wants. Paused rather than cleared, so the
   * queue and the position survive and the music picks up afterwards.
   */

  const playNow = useCallback(
    (next: QueuedTrack) => send('music:load', { trackId: next.id }),
    [send],
  )

  const onQueued = useCallback(
    (
      { item: added, items }: { item: QueuedTrack; items: QueuedTrack[] },
      playImmediately: boolean,
    ) => {
      /* The REST reply is already the new queue, so seed it rather than wait on
         the socket — see the identical note on the watch stage. */
      setQueue(items)
      if (playImmediately) setPendingPlayId(added.id)
    },
    [setQueue],
  )

  useEffect(() => {
    if (!pendingPlayId) return
    const target = queue.find((entry) => entry.id === pendingPlayId)
    if (!target) return
    playNow(target)
    setPendingPlayId(null)
  }, [pendingPlayId, queue, playNow])

  const onEnded = useCallback(() => {
    if (!snapshot) return
    /* The seq stamps which track ended, so every client firing at the end of a
       song still only advances the queue once. */
    send('music:ended', { seq: snapshot.seq })
  }, [send, snapshot])

  /*
   * Keep the room playing when the queue runs dry.
   *
   * Searches for more from the artist that just finished and queues the first
   * result. This is a continuation, not a recommendation — it knows the name
   * of an artist and nothing about anyone's taste, which is exactly as much as
   * this app can honestly claim.
   *
   * Guarded by a ref rather than state so the check cannot re-enter while its
   * own request is still out; two of these racing would queue the same song
   * twice and skip past it.
   */
  const continuing = useRef(false)
  useEffect(() => {
    if (!roomId || !enabled) return
    /* Only when playback has genuinely stopped with nothing left to play. */
    if (!snapshot || snapshot.track || queue.length > 0) return
    if (continuing.current) return

    const artist = lastArtist.current
    if (!artist) return

    continuing.current = true
    void musicApi
      .fetchSuggestions(roomId, artist)
      .then(async (result) => {
        const next = result.more[0]
        if (!next) return
        const queued = await musicApi.addToQueue(roomId, {
          source: 'youtube',
          ref: next.id,
          title: next.title,
          artist: next.channel,
          album: null,
          artwork: next.thumbnail,
          duration: null,
        })
        setQueue(queued.items)
        setPendingPlayId(queued.item.id)
      })
      .catch(() => undefined)
      .finally(() => {
        continuing.current = false
      })
  }, [roomId, enabled, snapshot, queue.length, setQueue])

  /*
   * The last YouTube video this room played.
   *
   * Kept so the player below can outlive the track that introduced it — see
   * the note there. Cleared only when the room changes, because that is the
   * one moment the whole session is genuinely being torn down.
   */
  const [stickyYouTubeRef, setStickyYouTubeRef] = useState<string | null>(null)

  /*
   * Songs YouTube would not play here, and the upload used in their place.
   *
   * Kept on this device only: the queue still names the original, so a person
   * in a country where it plays carries on with that one, and nobody's queue
   * is rewritten behind their back. Remembered across reloads so the same
   * song does not fail first every time.
   */
  const [stand, setStand] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem(STAND_IN_KEY) ?? '{}') as Record<string, string>
    } catch {
      return {}
    }
  })
  const tried = useRef(new Map<string, string[]>())
  const playedRef = track?.source === 'youtube' ? (stand[track.ref] ?? track.ref) : null
  useEffect(() => {
    if (playedRef) setStickyYouTubeRef(playedRef)
  }, [playedRef])

  /* YouTube's "this one can't be embedded" family: the song is fine, this upload is not. */
  const BLOCKED = [5, 100, 101, 150]
  const onPlayerError = useCallback(
    (message: string, code?: number) => {
      if (!roomId || !track || track.source !== 'youtube' || code === undefined || !BLOCKED.includes(code)) {
        setError(message)
        return
      }
      const failed = playedRef ?? track.ref
      const before = tried.current.get(track.ref) ?? [track.ref]
      const skip = [...new Set([...before, failed])]
      tried.current.set(track.ref, skip)
      if (skip.length > 4) {
        setError(message)
        return
      }

      setError('That upload will not play here — finding another one…')
      musicApi
        .findAlternative(roomId, { title: track.title, artist: track.artist, duration: track.duration }, skip)
        .then((found) => {
          if (!found) {
            setError(message)
            return
          }
          setError(null)
          setStand((current) => {
            const next = { ...current, [track.ref]: found.ref }
            try {
              localStorage.setItem(STAND_IN_KEY, JSON.stringify(next))
            } catch {
              /* A full or blocked store only means it is looked up again next time. */
            }
            return next
          })
        })
        .catch(() => setError(message))
    },
    [roomId, track, playedRef],
  )
  useEffect(() => {
    setStickyYouTubeRef(null)
  }, [roomId])

  /* Remembered past the end of the song, since the track is null by the time
     the continuation above needs to know what was playing. */
  const lastArtist = useRef<string | null>(null)
  useEffect(() => {
    if (track?.artist) lastArtist.current = track.artist
  }, [track?.artist])

  const onDuration = useCallback(
    (seconds: number) => {
      if (!track) return
      send('music:duration', { trackId: track.id, duration: Math.round(seconds) })
    },
    [send, track],
  )

  /*
   * Play or pause for the room. This device's position goes with it only
   * when it agrees with the room — a listener who has fallen behind pausing
   * at *their* spot used to pull everyone back to it.
   */
  const playPause = useCallback(() => {
    if (!snapshot) return
    const here = handle?.getPosition()
    send('music:control', {
      action: snapshot.playing ? 'pause' : 'play',
      position: here !== undefined && Math.abs(here - targetPosition()) <= 1.5 ? here : undefined,
    })
  }, [snapshot, handle, send, targetPosition])

  const value = useMemo<MusicContextValue>(
    () => ({
      roomId,
      snapshot,
      queue,
      setQueue,
      connected,
      targetPosition,
      send,
      handle,
      position,
      duration,
      soundHeld: keeper.soundHeld,
      playPause,
      error,
      setError,
      volume,
      setVolume,
      analyserSource,
      singalong,
      playNow,
      onQueued,
      canSearch,
    }),
    [
      roomId,
      snapshot,
      queue,
      setQueue,
      connected,
      targetPosition,
      send,
      handle,
      position,
      duration,
      keeper.soundHeld,
      playPause,
      error,
      volume,
      analyserSource,
      singalong,
      playNow,
      onQueued,
      canSearch,
    ],
  )

  return (
    <MusicContext.Provider value={value}>
      {/*
        Mounted here, so the audio survives the page being closed — and bounded
        here, because a player is the one part of this tree that hands control
        to somebody else's code.

        The YouTube iframe API throws from inside its own cross-origin script,
        which surfaces as an un-stacked "Script error." raised out of our effect.
        React treats that as a failed mount and, with nothing to catch it above,
        unmounts the whole application to a black page. A failed player should
        cost the room its music, not its interface.
      */}
      <ErrorBoundary
        resetKey={track?.ref}
        fallback={() => null}
      >
        {/*
          Keyed on what is playing, not on which queue row it came from.

          `track.id` is the queue row's id, and pressing play always inserts a
          fresh row — so keying on it tore the player down and built a new one
          even when the same song was chosen again. For an `<audio>` element
          that is merely wasteful; for the YouTube API it is the thing that
          breaks it, because a `destroy()` immediately followed by a
          `new Player()` catches the SDK mid-teardown and it dereferences an
          iframe it has already dropped.

          Keyed on the ref, replaying the same song reuses the player and the
          sync engine simply seeks it, which is both correct and what the API
          is designed for.
        */}
        {roomId && track?.source === 'file' && (
          <TrackPlayer
            key={track.ref}
            src={track.ref}
            startAt={targetPosition()}
            volume={volume}
            onHandle={setHandle}
            onEnded={onEnded}
            onError={setError}
            onDuration={onDuration}
          />
        )}

        {/*
          Mounted from the first YouTube track until you leave the room.

          Not conditional on YouTube being what is playing *now*: taking it
          away calls `destroy()`, and the moment that most often happens is a
          queue running out — which is to say, during the SDK's own ENDED
          event. That was the crash left after the remount one. Idle, it is a
          paused off-screen iframe holding no attention and driving nothing.
        */}
        {roomId && stickyYouTubeRef && (
          <YouTubeTrackPlayer
            key="youtube"
            videoId={stickyYouTubeRef}
            active={track?.source === 'youtube'}
            startAt={targetPosition()}
            volume={volume}
            onHandle={setHandle}
            onEnded={onEnded}
            onError={onPlayerError}
            onDuration={onDuration}
          />
        )}
      </ErrorBoundary>

      {children}
    </MusicContext.Provider>
  )
}
