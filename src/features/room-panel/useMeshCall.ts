import { useCallback, useEffect, useRef, useState } from 'react'

import { api } from '@/lib/api'
import { getSocket } from '@/lib/socket'

/**
 * A full-mesh WebRTC call.
 *
 * Every participant holds a peer connection to every other one, and media goes
 * browser to browser — the server only introduces people and relays SDP/ICE.
 * That keeps the infrastructure at zero, at the cost of scaling: n participants
 * means n−1 uploads each, which is fine for the handful of people a room is for
 * and would not be for forty.
 *
 * Negotiation follows the "perfect negotiation" pattern. Both sides add their
 * tracks as soon as they know about each other, so both try to offer at once;
 * rather than trying to elect an initiator, one side is designated polite and
 * rolls back when it collides. Comparing socket ids gives both ends the same
 * answer without another round trip.
 */

/**
 * Fallback when the server can't be reached for its ICE config.
 *
 * STUN-only, and therefore only good for peers that can reach each other
 * directly — which in practice means the same network.
 */
const STUN_ONLY: RTCIceServer[] = [
  {
    urls: [
      'stun:stun.l.google.com:19302',
      'stun:stun1.l.google.com:19302',
      'stun:stun.cloudflare.com:3478',
    ],
  },
]

type IceConfig = { iceServers: RTCIceServer[]; relay: boolean }

let icePromise: Promise<IceConfig> | null = null
let iceFetchedAt = 0
/*
 * Relay credentials are short-lived (Metered issues expiring ones), so a tab
 * left open for an evening must not keep handing out yesterday's. Five
 * minutes is long enough that a burst of joins shares one fetch.
 */
const ICE_TTL_MS = 5 * 60_000

/**
 * ICE servers, from the server.
 *
 * Deliberately not hardcoded here. Relay credentials are billable secrets and
 * anything in this file ships to every visitor; the server holds them and
 * hands out what the browser needs. Cached for the tab, because the answer
 * doesn't change between calls.
 */
function loadIce(): Promise<IceConfig> {
  if (icePromise && Date.now() - iceFetchedAt > ICE_TTL_MS) icePromise = null
  if (!icePromise) {
    iceFetchedAt = Date.now()
    icePromise = api
      .get<IceConfig>('/ice')
      .then((config) => ({
        iceServers: config.iceServers?.length ? config.iceServers : STUN_ONLY,
        relay: Boolean(config.relay),
      }))
      .catch(() => {
        /*
         * The failure is not cached, only the success.
         *
         * A transient blip — the tunnel restarting, a slow first request —
         * would otherwise fall back to STUN-only and stay there for the rest
         * of the tab's life, since the module-level cache never expires. The
         * next call to `loadIce` (the next time someone presses Start) gets a
         * fresh attempt instead of repeating a stale failure.
         */
        icePromise = null
        return { iceServers: STUN_ONLY, relay: false }
      })
  }
  return icePromise
}

/** Holds each outgoing video stream to a bitrate a phone network can sustain. */
function capVideo(sender: RTCRtpSender) {
  try {
    const params = sender.getParameters()
    if (!params.encodings?.length) params.encodings = [{}]
    params.encodings[0]!.maxBitrate = VIDEO_BITRATE
    params.encodings[0]!.maxFramerate = 24
    /* When the connection tightens, the picture gives way before the voice does. */
    params.encodings[0]!.priority = 'low'
    params.encodings[0]!.networkPriority = 'low'
    void sender.setParameters(params).catch(() => undefined)
  } catch {
    /* Not supported here: the browser picks its own rate. */
  }
}

/**
 * Voice first. A call where the picture stutters is fine; one where the voice
 * breaks up into robot noise is not. High priority tells the browser to keep
 * the audio whole and cut the video when the network can't carry both, and a
 * little more bitrate keeps Opus clear rather than squeezed.
 */
function favourVoice(sender: RTCRtpSender) {
  try {
    const params = sender.getParameters()
    if (!params.encodings?.length) params.encodings = [{}]
    params.encodings[0]!.priority = 'high'
    params.encodings[0]!.networkPriority = 'high'
    // Room for the voice and its spare copy (RED) without squeezing either.
    params.encodings[0]!.maxBitrate = 64_000
    void sender.setParameters(params).catch(() => undefined)
  } catch {
    /* Not supported here: the browser's defaults stand. */
  }
}

/**
 * Each piece of voice is sent twice (RED, "redundant audio").
 *
 * Robotic, stretched voice on calls between networks is lost packets: the
 * receiver has a hole and fills it by stretching what it has. With RED every
 * packet also carries a copy of the one before it, so a single loss is
 * covered by the next packet and nothing needs stretching. It costs a little
 * more upload — voice is tiny next to video — and it is what the big calling
 * apps do. Browsers without it just negotiate plain Opus.
 */
function sendVoiceTwice(pc: RTCPeerConnection, sender: RTCRtpSender) {
  try {
    const transceiver = pc.getTransceivers().find((t) => t.sender === sender)
    const codecs = RTCRtpReceiver.getCapabilities?.('audio')?.codecs
    if (!transceiver?.setCodecPreferences || !codecs) return
    const red = codecs.filter((c) => c.mimeType.toLowerCase() === 'audio/red')
    if (!red.length) return
    transceiver.setCodecPreferences([...red, ...codecs.filter((c) => c.mimeType.toLowerCase() !== 'audio/red')])
  } catch {
    /* Not supported: plain Opus, which still works. */
  }
}

export type CallPeer = {
  socketId: string
  userId: string
  name: string
  muted: boolean
  cameraOff: boolean
}

/** How the line to one person is doing, read from the browser's own stats every few seconds. */
export type CallQuality = {
  /** Straight between the two devices, or bounced through the relay (over UDP, or the slower TCP). */
  route: 'direct' | 'relay' | 'relay-tcp'
  /** Round trip in milliseconds. */
  rtt: number | null
  /** Share of their audio packets lost in the last few seconds, 0–100. */
  loss: number | null
}

export type RemotePeer = CallPeer & {
  stream: MediaStream | null
  /** Connection lost or never established — usually a NAT needing TURN. */
  failed: boolean
  quality?: CallQuality
}

export type CallStatus = 'idle' | 'requesting' | 'live' | 'denied' | 'unsupported' | 'full'

type Connection = {
  pc: RTCPeerConnection
  polite: boolean
  makingOffer: boolean
  ignoreOffer: boolean
  /**
   * ICE candidates that arrived before the remote description did.
   *
   * `addIceCandidate` throws if there is no remote description yet, and the
   * candidate is then gone for good. Since candidates routinely overtake the
   * offer they belong to, dropping them is a reliable way to produce a call
   * that negotiates fine and then never connects.
   */
  pending: RTCIceCandidateInit[]
  /** ICE restarts tried since this peer was last connected — capped, so it cannot loop. */
  restarts: number
  /** A pending "still down?" check after a drop. */
  watchdog: ReturnType<typeof setTimeout> | null
  /**
   * Signalling messages for this peer, applied one at a time.
   *
   * Each step is async; letting a candidate run while the description before
   * it is still being applied is how a call negotiates and then never
   * connects. A chain keeps them in the order they were sent.
   */
  queue: Promise<void>
}

/** Restarts allowed before a peer is shown as failed for good. */
const MAX_RESTARTS = 3
/** How long a "disconnected" peer gets to come back by itself before we re-gather. */
const DISCONNECT_GRACE_MS = 3_000
/**
 * Video sent to each person. In a mesh every viewer is a separate upload, and
 * relayed video is what burns through the relay — a capped, steady stream
 * connects more often and stutters less than an ambitious one that a phone
 * network can't hold.
 */
const VIDEO_BITRATE = 550_000

export function useMeshCall(roomId: string | null) {
  const [status, setStatus] = useState<CallStatus>('idle')
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [peers, setPeers] = useState<Record<string, RemotePeer>>({})
  const [userMuted, setMuted] = useState(false)
  const [gameMuted, setGameMutedState] = useState(false)
  const gameMuteRef = useRef(false)
  const userMuteRef = useRef(false)
  userMuteRef.current = userMuted
  const muted = userMuted || gameMuted
  const [cameraOff, setCameraOff] = useState(false)
  const cameraRef = useRef(cameraOff)
  cameraRef.current = cameraOff
  const [error, setError] = useState<string | null>(null)
  /** People on the call you have not joined, for the panel's badge. */
  const [othersOnCall, setOthersOnCall] = useState(0)
  /** Somebody just started one — prompts the rest of the room to come in. */
  const [invite, setInvite] = useState<{ name: string } | null>(null)

  const connections = useRef(new Map<string, Connection>())
  const stream = useRef<MediaStream | null>(null)
  const active = useRef(false)
  const ice = useRef<RTCIceServer[]>(STUN_ONLY)
  /** False when the server has no relay — cross-network calls cannot work. */
  const [relayAvailable, setRelayAvailable] = useState(true)

  /* Fetched up front so the first peer connection already has the relay,
     rather than gathering candidates without it and failing. */
  useEffect(() => {
    let cancelled = false
    void loadIce().then((config) => {
      if (cancelled) return
      ice.current = config.iceServers
      setRelayAvailable(config.relay)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const signal = useCallback(
    (to: string, data: unknown) => {
      if (!roomId) return
      getSocket().emit('call:signal', { roomId, to, data })
    },
    [roomId],
  )

  /** Build (or fetch) the connection to one peer and wire its events. */
  const connectionFor = useCallback(
    (peerId: string) => {
      const existing = connections.current.get(peerId)
      if (existing) return existing

      const socket = getSocket()
      /* Gathering a few candidates up front shaves a noticeable pause off the
         first connection, especially when a relay is involved. */
      const pc = new RTCPeerConnection({ iceServers: ice.current, iceCandidatePoolSize: 4 })
      /* Deterministic and symmetric: whoever has the smaller socket id is the
         polite one, and both ends compute the same answer independently. */
      const polite = (socket.id ?? '') < peerId

      const entry: Connection = {
        pc,
        polite,
        makingOffer: false,
        ignoreOffer: false,
        pending: [],
        restarts: 0,
        watchdog: null,
        queue: Promise.resolve(),
      }
      connections.current.set(peerId, entry)

      const local = stream.current
      if (local) {
        for (const track of local.getTracks()) {
          const sender = pc.addTrack(track, local)
          if (track.kind === 'video') capVideo(sender)
          else {
            favourVoice(sender)
            sendVoiceTwice(pc, sender)
          }
        }
      }

      pc.onnegotiationneeded = async () => {
        try {
          entry.makingOffer = true
          await pc.setLocalDescription()
          signal(peerId, { description: pc.localDescription })
        } catch {
          /* A negotiation that fails here is retried by the next event. */
        } finally {
          entry.makingOffer = false
        }
      }

      pc.onicecandidate = ({ candidate }) => {
        if (candidate) signal(peerId, { candidate })
      }

      pc.ontrack = ({ streams }) => {
        const [remote] = streams
        if (!remote) return
        /*
         * Create the entry if it isn't there yet rather than dropping the
         * stream. `ontrack` fires once; if it lands before the roster event
         * that introduces this peer, discarding it means a permanently black
         * tile for someone who is actually connected.
         */
        setPeers((current) => ({
          ...current,
          [peerId]: {
            socketId: peerId,
            userId: current[peerId]?.userId ?? '',
            name: current[peerId]?.name ?? 'Someone',
            muted: current[peerId]?.muted ?? false,
            cameraOff: current[peerId]?.cameraOff ?? false,
            stream: remote,
            failed: false,
          },
        }))
      }

      /*
       * Recovery.
       *
       * "disconnected" is often a blip (a phone switching networks, a lift)
       * and comes back on its own; if it hasn't within a few seconds, or the
       * connection has failed outright, ICE is restarted — re-gather and
       * re-offer — up to a few times. The impolite side goes first; the polite
       * side follows a moment later only if the first try didn't take, so the
       * two ends don't restart into each other.
       */
      const restart = () => {
        if (pc.connectionState === 'connected' || pc.signalingState === 'closed' || entry.restarts >= MAX_RESTARTS) return
        entry.restarts += 1
        /*
         * Fresh relay credentials first. A peer connection keeps the ICE
         * servers it was built with, and relay passwords expire — so a call
         * that has run a while would restart with a dead password and fail
         * again. `setConfiguration` swaps in the current ones before the
         * restart.
         */
        void loadIce().then((config) => {
          try {
            pc.setConfiguration({ ...pc.getConfiguration(), iceServers: config.iceServers })
          } catch {
            /* Cannot reconfigure this connection: the old servers stand. */
          }
          try {
            pc.restartIce()
          } catch {
            /* Older browsers lack restartIce; the tile already says failed. */
          }
        })
      }

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState
        if (entry.watchdog) clearTimeout(entry.watchdog)
        entry.watchdog = null

        if (state === 'connected') entry.restarts = 0
        const dead = state === 'failed' && entry.restarts >= MAX_RESTARTS

        setPeers((current) => {
          const peer = current[peerId]
          if (!peer) return current
          /* Recovered — clear the warning rather than leaving it stuck on. */
          return { ...current, [peerId]: { ...peer, failed: dead } }
        })

        if (state === 'failed') {
          entry.watchdog = setTimeout(restart, entry.polite ? 2_500 : 0)
        } else if (state === 'disconnected') {
          entry.watchdog = setTimeout(restart, DISCONNECT_GRACE_MS + (entry.polite ? 2_500 : 0))
        }
      }

      return entry
    },
    [signal],
  )

  const teardownPeer = useCallback((peerId: string) => {
    const entry = connections.current.get(peerId)
    if (entry?.watchdog) clearTimeout(entry.watchdog)
    entry?.pc.close()
    connections.current.delete(peerId)
    setPeers((current) => {
      const next = { ...current }
      delete next[peerId]
      return next
    })
  }, [])

  const closeAll = useCallback(() => {
    for (const entry of connections.current.values()) {
      if (entry.watchdog) clearTimeout(entry.watchdog)
      entry.pc.close()
    }
    connections.current.clear()
  }, [])

  const leave = useCallback(() => {
    active.current = false
    if (roomId) getSocket().emit('call:leave', { roomId })

    closeAll()

    stream.current?.getTracks().forEach((track) => track.stop())
    stream.current = null

    setPeers({})
    setLocalStream(null)
    setStatus('idle')
    setMuted(false)
    setCameraOff(false)
  }, [roomId, closeAll])

  /**
   * @param audioOnly Skip the camera entirely rather than requesting it and
   *   discarding it. The hub's quick Voice button uses this — pressing "Voice"
   *   shouldn't pop a camera permission prompt for someone who only wants to
   *   talk. It is not a different call, just a different way in: audio-only
   *   and full joins land in exactly the same room call, same peers.
   */
  const join = useCallback(
    async (audioOnly = false) => {
      if (!roomId || active.current) return

      /*
       * Camera and microphone need a secure context.
       *
       * Browsers only expose `mediaDevices` on HTTPS or on localhost — so the
       * moment a second person opens the app over the LAN at
       * `http://192.168.x.x:5173`, it is simply not there. That is a browser rule
       * with no way around it in code, and reporting it as "this browser cannot
       * make calls" sends people off debugging the wrong thing entirely.
       */
      if (!window.isSecureContext) {
        setStatus('unsupported')
        setError(
          'Camera and mic are blocked on an insecure connection. Browsers only allow them on HTTPS or localhost — open the app over HTTPS (a tunnel works) to call from another machine.',
        )
        return
      }

      if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
        setStatus('unsupported')
        setError('This browser cannot make calls.')
        return
      }

      setStatus('requesting')
      setError(null)

      let media: MediaStream
      /* Mono speech with the browser's echo, noise and level control — the settings phones are tuned for on calls. */
      const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }

      if (audioOnly) {
        try {
          media = await navigator.mediaDevices.getUserMedia({ audio: AUDIO })
          setCameraOff(true)
        } catch {
          setStatus('denied')
          setError('Microphone is blocked. Allow it and try again.')
          return
        }
      } else {
        try {
          media = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 640 }, height: { ideal: 480 } },
            audio: AUDIO,
          })
        } catch {
          /* No camera, or camera in use elsewhere — audio alone is still a call. */
          try {
            media = await navigator.mediaDevices.getUserMedia({ audio: AUDIO })
            setCameraOff(true)
          } catch {
            setStatus('denied')
            setError('Camera and microphone are blocked. Allow them and try again.')
            return
          }
        }
      }

      /*
       * Awaited here, not just left to the background effect.
       *
       * `iceServers` is a constructor-only option — a peer connection built
       * before this resolves is stuck on STUN alone forever, even after the
       * real config arrives. The background effect only *primes* the cache;
       * this is what guarantees the value is actually ready before
       * `call:join` can trigger the first `connectionFor()`. The fetch runs
       * in parallel with `getUserMedia` above rather than after it, so it
       * costs nothing extra.
       */
      ice.current = (await loadIce()).iceServers

      media.getAudioTracks().forEach((track) => { track.enabled = !(gameMuteRef.current || userMuteRef.current) })
      stream.current = media
      active.current = true
      setInvite(null)
      setLocalStream(media)
      setStatus('live')
      getSocket().emit('call:join', { roomId })
      getSocket().emit('call:state', { roomId, muted: gameMuteRef.current || userMuteRef.current, cameraOff: media.getVideoTracks().length === 0 })
    },
    [roomId],
  )

  /* Socket wiring. Kept separate from `join` so a peer arriving before we
     finished getting media is still handled. */
  useEffect(() => {
    if (!roomId) return
    const socket = getSocket()

    const addPeer = (peer: CallPeer) =>
      setPeers((current) => ({
        ...current,
        [peer.socketId]: { ...peer, stream: current[peer.socketId]?.stream ?? null, failed: false },
      }))

    const onPeers = ({ peers: list }: { peers: CallPeer[] }) => {
      for (const peer of list) {
        addPeer(peer)
        connectionFor(peer.socketId)
      }
    }

    const onPeerJoined = ({ peer }: { peer: CallPeer }) => {
      if (!active.current || peer.socketId === socket.id) return
      addPeer(peer)
      connectionFor(peer.socketId)
    }

    const onPeerLeft = ({ socketId }: { socketId: string }) => teardownPeer(socketId)

    const onRoster = ({ peers: list }: { peers: CallPeer[] }) => {
      setPeers((current) => {
        const next: Record<string, RemotePeer> = {}
        for (const peer of list) {
          if (peer.socketId === socket.id) continue
          next[peer.socketId] = {
            ...peer,
            stream: current[peer.socketId]?.stream ?? null,
            failed: current[peer.socketId]?.failed ?? false,
          }
        }
        return next
      })
    }

    const onCount = ({ roomId: id, count }: { roomId?: string; count: number }) => {
      if (id && id !== roomId) return
      setOthersOnCall(count)
      /* Nobody left on the call means the prompt is stale — drop it rather
         than invite someone into an empty room. */
      if (count === 0) setInvite(null)
    }

    const onStarted = ({ by }: { by: { name: string } }) => {
      if (!active.current) setInvite({ name: by.name })
    }

    const onFull = () => {
      setStatus('full')
      setError('This call is full.')
      leave()
    }

    const applySignal = async (from: string, entry: Connection, data: unknown) => {
      const { pc } = entry
      const payload = data as { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit }

      try {
        if (payload.description) {
          /* Glare: both sides offered at once. The impolite peer ignores the
             incoming offer and keeps its own; the polite one rolls back. */
          const collision =
            payload.description.type === 'offer' && (entry.makingOffer || pc.signalingState !== 'stable')

          entry.ignoreOffer = !entry.polite && collision
          if (entry.ignoreOffer) return

          await pc.setRemoteDescription(payload.description)

          /* Anything that overtook the description can be applied now. */
          for (const candidate of entry.pending.splice(0)) {
            await pc.addIceCandidate(candidate).catch(() => undefined)
          }

          if (payload.description.type === 'offer') {
            await pc.setLocalDescription()
            signal(from, { description: pc.localDescription })
          }
        } else if (payload.candidate) {
          if (!pc.remoteDescription) {
            entry.pending.push(payload.candidate)
            return
          }
          await pc.addIceCandidate(payload.candidate).catch(() => undefined)
        }
      } catch {
        /* A failed exchange shows up as a failed connection state, which the
           recovery above retries and the tile reports. */
      }
    }

    const onSignal = ({ from, data }: { from: string; data: unknown }) => {
      if (!active.current) return
      const entry = connectionFor(from)
      entry.queue = entry.queue.then(() => applySignal(from, entry, data))
    }

    /*
     * The socket came back after a drop — the tunnel restarting, a phone
     * waking up. The server saw the old connection leave the call, and this
     * one has a new id, so every peer connection we hold points at a call that
     * no longer exists. Without this the call just goes quiet while still
     * looking connected. Start fresh with the same camera and mic.
     */
    /* Ask who is already on the call — on opening, and again after any reconnect. */
    const peek = () => socket.emit('call:peek', { roomId })

    const onReconnect = () => {
      peek()
      if (!active.current || !stream.current) return
      closeAll()
      setPeers({})
      void loadIce().then((config) => {
        if (!active.current) return
        ice.current = config.iceServers
        socket.emit('call:join', { roomId })
        socket.emit('call:state', {
          roomId,
          muted: gameMuteRef.current || userMuteRef.current,
          cameraOff: (stream.current?.getVideoTracks().length ?? 0) === 0 || cameraRef.current,
        })
      })
    }

    socket.on('call:peers', onPeers)
    socket.on('call:peer-joined', onPeerJoined)
    socket.on('call:peer-left', onPeerLeft)
    socket.on('call:roster', onRoster)
    socket.on('call:count', onCount)
    socket.on('call:started', onStarted)
    socket.on('call:full', onFull)
    socket.on('call:signal', onSignal)
    socket.on('connect', onReconnect)
    if (socket.connected) peek()

    return () => {
      socket.off('call:peers', onPeers)
      socket.off('call:peer-joined', onPeerJoined)
      socket.off('call:peer-left', onPeerLeft)
      socket.off('call:roster', onRoster)
      socket.off('call:count', onCount)
      socket.off('call:started', onStarted)
      socket.off('call:full', onFull)
      socket.off('call:signal', onSignal)
      socket.off('connect', onReconnect)
    }
  }, [roomId, connectionFor, teardownPeer, signal, leave, closeAll])

  /* Leaving the room ends the call — a call outliving the room it belongs to
     would keep the camera light on with nothing on screen to explain it. */
  useEffect(() => {
    return () => {
      if (active.current) leave()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId])

  const publishState = useCallback(
    (nextMuted: boolean, nextCameraOff: boolean) => {
      if (roomId) getSocket().emit('call:state', { roomId, muted: nextMuted, cameraOff: nextCameraOff })
    },
    [roomId],
  )

  /* Tracks are disabled rather than removed: renegotiating the connection every
     time somebody taps mute would be slow and drop audio for a beat. */
  const toggleMute = useCallback(() => {
    if (gameMuteRef.current) return
    const next = !userMuteRef.current
    userMuteRef.current = next
    stream.current?.getAudioTracks().forEach((track) => {
      track.enabled = !next
    })
    setMuted(next)
    publishState(next, cameraOff)
  }, [cameraOff, publishState])

  // A game restriction is separate from the person's own mute preference.
  // Releasing it (including unmount) cannot unmute someone who muted themselves.
  const setGameMuted = useCallback((locked: boolean) => {
    gameMuteRef.current = locked
    setGameMutedState(locked)
    const next = locked || userMuteRef.current
    stream.current?.getAudioTracks().forEach((track) => { track.enabled = !next })
    publishState(next, cameraRef.current)
  }, [publishState])

  const toggleCamera = useCallback(() => {
    const next = !cameraOff
    stream.current?.getVideoTracks().forEach((track) => {
      track.enabled = !next
    })
    setCameraOff(next)
    publishState(muted, next)
  }, [muted, cameraOff, publishState])

  /*
   * The line to each person, measured. Polled every three seconds while the
   * call is live and shown under the tiles, so a bad call says why — relayed
   * over TCP, a long round trip, packets lost — instead of just sounding bad.
   */
  const lastAudio = useRef(new Map<string, { lost: number; received: number }>())
  useEffect(() => {
    if (status !== 'live') return
    const timer = window.setInterval(async () => {
      for (const [peerId, entry] of connections.current) {
        try {
          const stats = await entry.pc.getStats()
          let pair: RTCIceCandidatePairStats | undefined
          let lost = 0
          let received = 0
          stats.forEach((report) => {
            if (report.type === 'transport' && report.selectedCandidatePairId) pair = stats.get(report.selectedCandidatePairId)
            if (report.type === 'inbound-rtp' && report.kind === 'audio') {
              lost += report.packetsLost ?? 0
              received += report.packetsReceived ?? 0
            }
          })
          if (!pair) stats.forEach((report) => {
            if (report.type === 'candidate-pair' && report.nominated && report.state === 'succeeded') pair = report
          })
          if (!pair) continue
          const local = stats.get(pair.localCandidateId) as { candidateType?: string; relayProtocol?: string } | undefined
          const remote = stats.get(pair.remoteCandidateId) as { candidateType?: string } | undefined
          const relayed = local?.candidateType === 'relay' || remote?.candidateType === 'relay'
          const route: CallQuality['route'] = !relayed ? 'direct' : local?.relayProtocol && local.relayProtocol !== 'udp' ? 'relay-tcp' : 'relay'
          const before = lastAudio.current.get(peerId)
          lastAudio.current.set(peerId, { lost, received })
          const dLost = before ? lost - before.lost : 0
          const dReceived = before ? received - before.received : 0
          const loss = before && dLost + dReceived > 0 ? Math.round((dLost / (dLost + dReceived)) * 100) : null
          const rtt = pair.currentRoundTripTime !== undefined ? Math.round(pair.currentRoundTripTime * 1000) : null
          setPeers((current) => (current[peerId] ? { ...current, [peerId]: { ...current[peerId]!, quality: { route, rtt, loss } } } : current))
        } catch {
          /* A connection closing mid-read: the next tick catches up. */
        }
      }
    }, 3_000)
    return () => window.clearInterval(timer)
  }, [status])

  const hasCamera = (localStream?.getVideoTracks().length ?? 0) > 0

  /*
   * Your own level, read off the stream actually being sent.
   *
   * This used to be a second, separate `getUserMedia` capture just for a meter
   * — which meant the hub's quick Voice button was proving a *different*
   * microphone stream than the one the call transmitted, not the real one.
   * Analysing `localStream` itself means the ring can only ever show what
   * peers are actually hearing.
   *
   * A ref, not state: this updates every animation frame, and pushing that
   * through React would re-render everything downstream at 60fps for a value
   * only one small ring reads.
   */
  const micLevel = useRef(0)

  useEffect(() => {
    if (!localStream || localStream.getAudioTracks().length === 0) {
      micLevel.current = 0
      return
    }

    const audio = new AudioContext()
    const source = audio.createMediaStreamSource(localStream)
    const analyser = audio.createAnalyser()
    analyser.fftSize = 512
    source.connect(analyser)

    const samples = new Uint8Array(analyser.frequencyBinCount)
    let frame = 0

    const tick = () => {
      analyser.getByteTimeDomainData(samples)
      /* RMS around the 128 midpoint — peak alone flickers too hard to read
         as a voice level. */
      let sum = 0
      for (const sample of samples) {
        const centred = (sample - 128) / 128
        sum += centred * centred
      }
      micLevel.current = Math.min(1, Math.sqrt(sum / samples.length) * 3.2)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(frame)
      micLevel.current = 0
      void audio.close()
    }
  }, [localStream])

  return {
    status,
    error,
    localStream,
    peers: Object.values(peers),
    othersOnCall,
    relayAvailable,
    invite,
    dismissInvite: () => setInvite(null),
    muted,
    /** Muted by a game (Mafia at night), not by the person — they can't unmute until it lifts. */
    gameMuted,
    cameraOff,
    hasCamera,
    micLevel,
    join,
    leave,
    toggleMute,
    setGameMuted,
    toggleCamera,
  }
}
