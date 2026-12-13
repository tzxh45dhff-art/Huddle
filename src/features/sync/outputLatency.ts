/**
 * How long this device takes to turn "now playing" into sound you can hear.
 *
 * A wired speaker is a few milliseconds behind its player; Bluetooth earbuds
 * are routinely a fifth of a second or more. Two people holding the same
 * position are therefore not hearing the same moment — one of them is a long
 * way behind the other. Browsers that report it (`AudioContext.outputLatency`,
 * Chrome and Firefox) let the player run that much ahead, so the sound lands
 * together instead of the position.
 *
 * Read from a context of our own, started on the first touch of the page. Where
 * the browser will not say — Safari — this is zero, which changes nothing.
 */

import { onEveryGesture } from '@/features/sync/unlock'

/** Beyond this, a reading is nonsense or a pathological route; do not chase it. */
const MAX_SECONDS = 0.4

let context: AudioContext | null = null
let started = false

function start() {
  if (started || typeof window === 'undefined') return
  started = true
  onEveryGesture(() => {
    if (context) return
    try {
      context = new AudioContext({ latencyHint: 'interactive' })
      void context.resume().catch(() => undefined)
    } catch {
      /* No Web Audio here; no correction. */
    }
  })
}

/** Seconds of delay between a player's position and what reaches the ears. */
export function outputLatencySeconds(): number {
  start()
  if (!context) return 0
  const reported = (context as AudioContext & { outputLatency?: number }).outputLatency
  if (typeof reported !== 'number' || !Number.isFinite(reported) || reported <= 0) return 0
  return Math.min(MAX_SECONDS, reported)
}
