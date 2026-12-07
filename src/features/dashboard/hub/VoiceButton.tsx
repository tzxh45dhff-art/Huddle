import { useEffect, useRef } from 'react'
import { Mic, MicOff } from 'lucide-react'

import type { useMeshCall } from '@/features/room-panel/useMeshCall'
import { cn } from '@/lib/utils'

/**
 * The room's quick voice: one button, on or off.
 *
 * It joins the room's one call — the same call as "Chat & call" — with the
 * microphone only. It used to be a separate voice system relayed through the
 * server, and the two could not hear each other: someone on Voice and someone
 * on the call were in different rooms without knowing it. One call means
 * whoever is talking, by either way in, hears everyone else.
 */
export function VoiceButton({ call }: { call: ReturnType<typeof useMeshCall> }) {
  const { status, micLevel: level, othersOnCall } = call
  const ring = useRef<HTMLSpanElement>(null)

  const live = status === 'live'
  const toggle = () => (live ? call.leave() : void call.join(true))

  /* Written to a CSS variable from inside the animation frame rather than
     kept in state — a voice meter re-rendering React at 60fps would drag the
     3D hub canvas down with it. */
  useEffect(() => {
    if (!live) {
      ring.current?.style.setProperty('--level', '0')
      return
    }

    let frame = 0
    const tick = () => {
      ring.current?.style.setProperty('--level', level.current.toFixed(3))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [live, level])

  const label = live
    ? call.muted
      ? 'Muted'
      : 'Live in the room'
    : status === 'requesting'
      ? 'Asking for the mic…'
      : status === 'denied'
        ? 'Mic blocked'
        : status === 'unsupported'
          ? 'Not supported here'
          : status === 'full'
            ? 'Call is full'
            : othersOnCall > 0
              ? `${othersOnCall} talking · tap to join`
              : 'Mic off'

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={status === 'requesting'}
      aria-pressed={live}
      className={cn(
        'glass-pill-ink pointer-events-auto group/mic flex items-center gap-3 rounded-full py-2 pl-2 pr-5 outline-none',
        'transition-[border-color,box-shadow] duration-500 ease-glass',
        'hover:border-white/25 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-signal',
        'disabled:cursor-wait disabled:opacity-70',
        live && 'border-emerald-400/40',
      )}
    >
      <span className="relative grid size-10 shrink-0 place-items-center">
        {/* Scales with the measured level. Sits behind the icon so a loud
            moment blooms outward instead of shoving the glyph around. */}
        <span
          ref={ring}
          aria-hidden
          className={cn(
            'absolute inset-0 rounded-full transition-colors duration-500',
            live ? 'bg-emerald-400/25' : 'bg-white/10',
          )}
          style={{
            ['--level' as string]: 0,
            transform: 'scale(calc(1 + var(--level) * 0.55))',
          }}
        />
        <span
          className={cn(
            'relative grid size-10 place-items-center rounded-full ring-1 ring-inset transition-colors duration-500',
            live ? 'text-emerald-300 ring-emerald-400/40' : 'text-mist ring-white/15',
          )}
        >
          {live ? <Mic aria-hidden className="size-4" /> : <MicOff aria-hidden className="size-4" />}
        </span>
      </span>

      <span className="min-w-0 text-left">
        <span className="block font-display text-[0.85rem] font-semibold tracking-[-0.01em] text-chalk">
          Voice
        </span>
        <span className="block truncate text-[0.68rem] text-mist">{label}</span>
      </span>
    </button>
  )
}
