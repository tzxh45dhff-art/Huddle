import { useEffect, useRef, useState, type RefObject } from 'react'

/**
 * Keeps the companion off the things you need to press.
 *
 * The pet rides along in a corner of whatever activity is open, and every
 * activity lays itself out differently and scrolls under it — so sooner or
 * later a button ends up beneath it ("View title" on Streaming, a game's Start).
 * A better fixed corner only moves the problem. Instead the pet looks at what
 * is under it, and if anything there can be pressed or typed into it steps to
 * the first spot around the edges that is clear, and goes back home when its
 * own corner frees up again.
 *
 * Looked at when the page scrolls or resizes and every second or so for
 * anything that moves on its own; each look is a few dozen hit tests.
 */
const PRESSABLE = 'button, a[href], input, select, textarea, label, summary, [role="button"], [role="tab"], [role="slider"], [role="link"], [contenteditable="true"]'
const MARGIN = 14
/** The tucked bubble: what the pet shrinks to when no spot is big enough for all of it. */
const BUBBLE = { width: 44, height: 44 }

type Spot = { left: number; top: number }
type Size = { width: number; height: number }
export type Dodge = { spot: Spot | null; crowded: boolean }

/**
 * Where to put the companion, and whether it has to make itself small.
 *
 * Spots are tried in order — its own corner, the other bottom corner, the
 * middle of either side, the top corners under the header — for the pet at
 * full size first. If none is clear (a wall of posters, say), it is `crowded`:
 * shown as its small bubble, placed the same way, and it grows back the moment
 * a spot big enough for all of it opens up. The full size is remembered while
 * it is small, so it can't flicker between the two.
 */
export function useDodge(box: RefObject<HTMLElement | null>, active: boolean, scope: string): Dodge {
  const [state, setState] = useState<Dodge>({ spot: null, crowded: false })
  const stateRef = useRef(state)
  stateRef.current = state
  /** Its own corner's bottom-left point, measured while it sits there at full size. */
  const home = useRef<{ left: number; bottom: number } | null>(null)
  const full = useRef<Size | null>(null)

  useEffect(() => {
    setState({ spot: null, crowded: false })
    home.current = null
    full.current = null
    if (!active) return

    const blocked = (at: Spot, size: Size) => {
      if (at.left < 0 || at.top < 0 || at.left + size.width > window.innerWidth || at.top + size.height > window.innerHeight) return Infinity
      let hits = 0
      for (let i = 1; i <= 4; i++) {
        for (let j = 1; j <= 3; j++) {
          const x = at.left + (size.width * i) / 5
          const y = at.top + (size.height * j) / 4
          for (const el of document.elementsFromPoint(x, y)) {
            if (box.current?.contains(el)) continue
            if (el.closest(PRESSABLE)) hits += 1
            break
          }
        }
      }
      return hits
    }

    /* The places to try for something this size: home (null) first, then around the edges. */
    const spotsFor = (size: Size, base: { left: number; bottom: number }): (Spot | null)[] => {
      const right = window.innerWidth - size.width - MARGIN
      const middle = Math.round(window.innerHeight * 0.45 - size.height / 2)
      const homeTop = base.bottom - size.height
      return [null, { left: right, top: homeTop }, { left: base.left, top: middle }, { left: right, top: middle }, { left: right, top: 96 }, { left: base.left, top: 96 }]
    }

    const best = (size: Size, base: { left: number; bottom: number }) => {
      let found: { spot: Spot | null; hits: number } | null = null
      for (const candidate of spotsFor(size, base)) {
        const at = candidate ?? { left: base.left, top: base.bottom - size.height }
        const hits = blocked(at, size)
        if (hits === 0) return { spot: candidate, hits }
        if (!found || hits < found.hits) found = { spot: candidate, hits }
      }
      return found!
    }

    const look = () => {
      const el = box.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      if (rect.width === 0) return
      const current = stateRef.current
      if (!current.crowded) full.current = { width: rect.width, height: rect.height }
      if (!current.spot && !current.crowded) home.current = { left: rect.left, bottom: rect.bottom }
      const base = home.current ?? { left: rect.left, bottom: rect.bottom }
      const big = full.current ?? { width: rect.width, height: rect.height }

      const roomy = best(big, base)
      const next: Dodge = roomy.hits === 0 ? { spot: roomy.spot, crowded: false } : { spot: best(BUBBLE, base).spot, crowded: true }
      if (next.crowded === current.crowded && next.spot?.left === current.spot?.left && next.spot?.top === current.spot?.top) return
      setState(next)
    }

    let pending = 0
    const soon = () => {
      window.clearTimeout(pending)
      pending = window.setTimeout(look, 180)
    }
    const first = window.setTimeout(look, 600)
    const timer = window.setInterval(look, 1500)
    window.addEventListener('scroll', soon, true)
    window.addEventListener('resize', soon)
    return () => {
      window.clearTimeout(first)
      window.clearTimeout(pending)
      window.clearInterval(timer)
      window.removeEventListener('scroll', soon, true)
      window.removeEventListener('resize', soon)
    }
  }, [active, scope, box])

  return state
}
