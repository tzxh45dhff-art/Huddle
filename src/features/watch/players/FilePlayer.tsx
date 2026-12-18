import { useEffect, useRef, useState } from 'react'
import Hls from 'hls.js'

import type { AudioTrackInfo, PlayerHandle, SubtitleTrack } from '@/features/watch/types'

/**
 * A direct media URL in a plain `<video>`.
 *
 * The best-behaved of the three sources: arbitrary playback rates mean drift is
 * absorbed by running imperceptibly fast or slow instead of seeking, so a
 * client that falls behind catches up without anyone seeing a jump.
 *
 * Handles both shapes a file can arrive in. A plain MP4 the element plays by
 * itself. An HLS playlist it cannot, except on Safari — everywhere else the
 * manifest has to be parsed in JavaScript and the segments fed in, which is
 * what `hls.js` is for. Both end up driving the same `<video>`, so everything
 * downstream — the sync engine, the drift loop, the handle below — is unaware
 * of which one it got.
 */

const isHls = (src: string) => /\.m3u8(\?|$)/i.test(src)

/**
 * Whether to hand HLS to the browser itself rather than to hls.js.
 *
 * Only Apple's player. Asking the element whether it "can play" HLS used to
 * mean Safari, but recent Chrome — desktop and Android — answers "maybe" too,
 * and its built-in HLS took about fifteen seconds to start one of our films
 * (hls.js: under half a second, same file, same network). The room's clock
 * runs on while it waits, so the film sat on "Loading" and then chased the
 * room from one stall to the next. Everything that can run hls.js does,
 * except Safari and iOS, whose own player is good and the only one that does
 * fullscreen and AirPlay properly there.
 */
const playsHlsNatively = (element: HTMLVideoElement) => {
  if (!element.canPlayType('application/vnd.apple.mpegurl')) return false
  if (!Hls.isSupported()) return true
  const agent = navigator.userAgent
  const iOS = /iPad|iPhone|iPod/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const safari = /Safari\//.test(agent) && !/Chrome|Chromium|CriOS|Android|Edg|OPR|Firefox|FxiOS/.test(agent)
  return iOS || safari
}

/** A phone, a small tablet, or anything short on memory — where buffer quotas are tight. */
const smallDevice = () => {
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
  return (memory !== undefined && memory <= 4) || window.matchMedia('(max-width: 900px), (pointer: coarse)').matches
}

/*
 * `HTMLMediaElement.audioTracks` — Safari's own multi-audio API for native
 * HLS. It never made it into a finished standard, so TypeScript's DOM types
 * do not carry it even though the browser genuinely implements it. This is
 * the minimal shape used below, not a claim that it's standard.
 */
type NativeAudioTrack = { id: string; label: string; language: string; enabled: boolean }
type NativeAudioTrackList = EventTarget & { length: number; [index: number]: NativeAudioTrack }
type WithNativeAudioTracks = HTMLVideoElement & { audioTracks?: NativeAudioTrackList }

export function FilePlayer({
  src,
  startAt,
  subtitles,
  onHandle,
  onEnded,
  onError,
  onAudioTracksChanged,
  onIntentChanged,
}: {
  src: string
  startAt: number
  /** Published WebVTT tracks. Rendered as `<track>` children below. */
  subtitles?: SubtitleTrack[]
  onHandle: (handle: PlayerHandle | null) => void
  onEnded: () => void
  onError: (message: string) => void
  /**
   * Fired whenever the alternate-audio list might have changed — a new video
   * loaded, or the source finished discovering its tracks after playback
   * already started. The handle's `getAudioTracks` is the source of truth;
   * this is only the doorbell telling the caller to go read it again.
   */
  onAudioTracksChanged?: () => void
  /**
   * The player was played or paused by something that is not us.
   *
   * On a phone, fullscreen hands the video to the operating system's own
   * player, and its pause button talks straight to the element — as do the
   * lock screen, the headphone button, and CarPlay. None of that goes through
   * this app's controls, so without this the room never hears about it: it
   * goes on believing the film is running, its clock keeps advancing, and the
   * drift correction starts seeking a stopped video to catch it up. Each seek
   * paints one new frame, which is what a paused film creeping forward every
   * few seconds actually is.
   */
  onIntentChanged?: (playing: boolean) => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  const buffering = useRef(false)
  const [ready, setReady] = useState(false)
  /* False once this player is on its way out. A video torn down for the next
     one still fires a last `pause`, and that is not anybody asking the room
     to stop. */
  const alive = useRef(true)
  /** Until when pauses are the player's own doing (a source swap), not a person's. */
  const quietUntil = useRef(0)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  /* The hls.js instance backing the current source, or null off of it — the
     handle reads audio tracks through this rather than through closure state,
     since hls.js's own arrays are already the source of truth. */
  const hlsRef = useRef<Hls | null>(null)

  const startRef = useRef(startAt)
  startRef.current = startAt

  /* Callbacks land in an effect that must not re-run when the parent
     re-renders — attaching HLS twice tears down playback mid-frame. */
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError
  /* Through a ref so the element's handlers never need re-binding. */
  const onIntentRef = useRef(onIntentChanged)
  onIntentRef.current = onIntentChanged
  const onTracksRef = useRef(onAudioTracksChanged)
  onTracksRef.current = onAudioTracksChanged

  useEffect(() => {
    setReady(false)
  }, [src])

  /*
   * Attach the media source.
   *
   * Safari plays HLS natively and must be left to do it: running hls.js on top
   * of a player that already understands the format costs a JavaScript
   * transmux for no benefit, and on iOS fullscreen only works properly for the
   * native path.
   */
  useEffect(() => {
    const element = video.current
    if (!element) return
    /* Swapping the source can fire a pause the room never asked for — one the
       room must not hear, or switching to the CDN copy would pause everyone. */
    quietUntil.current = performance.now() + 2000

    if (!isHls(src)) {
      element.src = src
      return () => {
        element.removeAttribute('src')
        element.load()
      }
    }

    if (playsHlsNatively(element)) {
      element.src = src

      /* Safari discovers alternate audio asynchronously, same as hls.js does
         — the list is empty for a moment after `src` is set. */
      const nativeElement = element as WithNativeAudioTracks
      const onChange = () => onTracksRef.current?.()
      nativeElement.audioTracks?.addEventListener('addtrack', onChange)
      nativeElement.audioTracks?.addEventListener('change', onChange)

      return () => {
        nativeElement.audioTracks?.removeEventListener('addtrack', onChange)
        nativeElement.audioTracks?.removeEventListener('change', onChange)
        element.removeAttribute('src')
        element.load()
      }
    }

    if (!Hls.isSupported()) {
      onErrorRef.current("This browser can't play HLS video.")
      return
    }

    const hls = new Hls({
      /*
       * Buffer as far ahead as the browser will allow, and start before play.
       *
       * The defaults are tuned for live streams that must not run ahead of the
       * broadcast. This is a fixed file on object storage, and the room is
       * frequently paused mid-film — every second spent paused is a second
       * that could have been spent fetching, and on a slow line that is the
       * difference between watching and stalling.
       *
       * `startFragPrefetch` is the one that matters most: it defaults to
       * false, which means nothing at all is fetched until somebody presses
       * play. The first press then pays for the whole startup.
       *
       * How far ahead it actually reaches is
       *   min(max(8 · maxBufferSize / bitrate, maxBufferLength), maxMaxBufferLength)
       * so `maxBufferSize` is the real lever and the seconds are its bounds.
       *
       * Sized to what the browser will actually grant, not past it. Asking for
       * more than the quota (Chrome allows roughly 150MB of video on a
       * computer, far less on a phone) is not free: the append is refused,
       * hls.js flushes part of the buffer and refetches it, and that churn is
       * exactly the stutter it was meant to prevent — worst on a phone, where
       * memory is also what the rest of the page needs.
       */
      startFragPrefetch: true,
      maxBufferLength: 60,
      maxBufferSize: (smallDevice() ? 50 : 140) * 1000 * 1000,
      maxMaxBufferLength: 600,
      /* A phone screen has no use for the full-resolution copy, and decoding one
         is what makes a small device drop frames. Pick the rung that fits the
         player; the picture is the same at that size. */
      capLevelToPlayerSize: true,
      /* Behind the playhead, though, a long buffer only costs memory — the
         room decides where playback is, and nobody scrubs backwards far. */
      backBufferLength: 30,
      enableWorker: true,
    })
    hlsRef.current = hls

    hls.on(Hls.Events.ERROR, (_event, data) => {
      /* Most errors are recoverable and hls.js expects to be told to try:
         a dropped segment or a stalled network is normal on a long film and
         should not end playback. Only a genuinely fatal one surfaces. */
      if (!data.fatal) return

      if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
        hls.startLoad()
        return
      }
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
        hls.recoverMediaError()
        return
      }

      onErrorRef.current("That video couldn't be played — the stream may still be publishing.")
      hls.destroy()
    })

    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => onTracksRef.current?.())
    hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, () => onTracksRef.current?.())

    hls.loadSource(src)
    hls.attachMedia(element)

    return () => {
      hlsRef.current = null
      hls.destroy()
    }
  }, [src])

  useEffect(() => {
    if (!ready || !video.current) return

    const element = video.current
    const nativeElement = element as WithNativeAudioTracks

    /* Distinguishing the two audio APIs is the one thing every method here
       has to do: hls.js is authoritative whenever it's attached, and the
       browser's own `audioTracks` only applies to native Safari HLS (or is
       simply absent on a browser that never implements it). */
    const getAudioTracks = (): AudioTrackInfo[] => {
      if (hlsRef.current) {
        return hlsRef.current.audioTracks.map((track, index) => ({
          id: index,
          language: track.lang || 'und',
          label: track.name || track.lang || `Track ${index + 1}`,
        }))
      }
      const list = nativeElement.audioTracks
      if (!list) return []
      return Array.from({ length: list.length }, (_, index) => {
        const track = list[index]!
        return {
          id: index,
          language: track.language || 'und',
          label: track.label || track.language || `Track ${index + 1}`,
        }
      })
    }

    const getAudioTrack = (): number => {
      if (hlsRef.current) return hlsRef.current.audioTrack
      const list = nativeElement.audioTracks
      if (!list) return 0
      for (let index = 0; index < list.length; index += 1) {
        if (list[index]!.enabled) return index
      }
      return 0
    }

    const setAudioTrack = (id: number) => {
      if (hlsRef.current) {
        hlsRef.current.audioTrack = id
        return
      }
      const list = nativeElement.audioTracks
      if (!list) return
      /* The spec says setting one `enabled` track in an exclusive group turns
         the others off automatically, but that behaviour is inconsistent
         enough across engines that it isn't worth trusting — set it
         explicitly rather than debug a "two tracks at once" report later. */
      for (let index = 0; index < list.length; index += 1) {
        list[index]!.enabled = index === id
      }
    }

    /*
     * Subtitle visibility runs through `textTracks`, not the `<track>` DOM
     * nodes. React owns those elements, so setting `.mode` on the live
     * TextTrack list is the only way to change what's showing without
     * fighting the renderer over attributes.
     */
    const getSubtitleTrack = () => {
      const tracks = element.textTracks
      for (let index = 0; index < tracks.length; index += 1) {
        if (tracks[index]!.mode === 'showing') return index
      }
      return -1
    }

    const setSubtitleTrack = (index: number) => {
      const tracks = element.textTracks
      for (let position = 0; position < tracks.length; position += 1) {
        /* `hidden` rather than `disabled` for the ones being turned off: it
           keeps the cues parsed, so switching languages back is instant
           instead of re-fetching the file. */
        tracks[position]!.mode = position === index ? 'showing' : 'hidden'
      }
    }

    const handle: PlayerHandle = {
      /* Only a policy refusal counts as "no" — an AbortError just means a
         newer load or pause overtook this play, which is not the browser
         holding sound back. */
      play: () =>
        element.play().then(
          () => true,
          (cause: unknown) => !(cause instanceof DOMException && cause.name === 'NotAllowedError'),
        ),
      pause: () => element.pause(),
      setMuted: (muted) => {
        element.muted = muted
      },
      isPlaying: () => !element.paused && !element.ended && element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA,
      seek: (seconds) => {
        element.currentTime = Math.max(0, seconds)
      },
      setRate: (rate) => {
        element.playbackRate = rate
      },
      getPosition: () => element.currentTime || 0,
      getDuration: () => (Number.isFinite(element.duration) ? element.duration : 0),
      /* Read from the element as well as the events: a stall that ended in a
         pause never fires `playing`, and a flag left up would hold off every
         recovery after it. */
      isBuffering: () => !element.paused && (buffering.current || element.readyState < HTMLMediaElement.HAVE_FUTURE_DATA),
      isPaused: () => element.paused,
      supportsFineRate: true,
      getAudioTracks,
      getAudioTrack,
      setAudioTrack,
      getSubtitleTrack,
      setSubtitleTrack,
      getVideoElement: () => video.current,
    }

    onHandle(handle)
    return () => onHandle(null)
  }, [ready, onHandle])

  /* Stop playback hard on unmount — removing the element from the DOM is not
     enough; the browser can keep the media session (and its audio) alive on a
     detached node until GC collects it. */
  useEffect(() => {
    const el = video.current
    return () => {
      if (!el) return
      el.pause()
      el.removeAttribute('src')
      el.load()
    }
  }, [])

  return (
    <video
      ref={video}
      className="absolute inset-0 size-full bg-black object-contain"
      playsInline
      /* Ours are the only controls — see the note in YouTubePlayer. */
      controls={false}
      preload="auto"
      onLoadedMetadata={() => {
        if (video.current && startRef.current > 1) video.current.currentTime = startRef.current
        setReady(true)
      }}
      /*
       * Reported for any pause, ours included — the room is keyed on intent
       * and re-broadcasting a pause it already knows about is a no-op, where
       * missing one is the bug above.
       */
      onPause={() => {
        buffering.current = false
        if (alive.current && performance.now() > quietUntil.current) onIntentRef.current?.(false)
      }}
      onPlay={() => {
        if (alive.current) onIntentRef.current?.(true)
      }}
      onWaiting={() => {
        buffering.current = true
      }}
      onPlaying={() => {
        buffering.current = false
      }}
      onEnded={onEnded}
      onError={() => {
        /* With HLS the element's own error is a symptom — hls.js reports the
           real cause through its ERROR event, and reporting both would race
           two different messages onto the screen. */
        if (isHls(src) && video.current && !playsHlsNatively(video.current)) return
        onErrorRef.current(
          "That file couldn't be played. It needs to be a direct video URL the browser can fetch — and the host has to allow it.",
        )
      }}
    >
      {/* Off until asked for. `default` would burn one in as showing, and a
          film that starts with subtitles nobody chose is worse than one that
          starts without. */}
      {subtitles?.map((track) => (
        <track
          key={track.url}
          kind="subtitles"
          src={track.url}
          srcLang={track.language}
          label={track.label}
        />
      ))}
    </video>
  )
}
