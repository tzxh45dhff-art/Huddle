import { useLayoutEffect, useState, type RefObject } from 'react'

/**
 * Slide an absolutely placed bubble until it is fully on screen.
 *
 * The pet's speech bubbles are placed relative to the pet, and the pet lives
 * wherever someone drags it — so near an edge, and on a phone especially, a
 * bubble could hang off the side or the top. Returns the sideways shift so a
 * tail can be moved back to keep pointing at the pet.
 *
 * Applied as `transform`, which moves the element whichever edge it is pinned
 * by (a margin does nothing to one pinned by its right edge). So the element
 * must not be a framer-motion one, which owns its own `transform`: put the ref
 * on a plain wrapper around the animated bubble.
 */
export function useKeepOnScreen(ref: RefObject<HTMLElement | null>, key: unknown, margin = 10) {
  const [shift, setShift] = useState(0)

  useLayoutEffect(() => {
    const element = ref.current
    if (!key || !element) {
      setShift(0)
      return
    }
    const place = () => {
      element.style.transform = ''
      const rect = element.getBoundingClientRect()
      const right = window.innerWidth - margin
      const bottom = window.innerHeight - margin
      const next = rect.left < margin ? margin - rect.left : rect.right > right ? right - rect.right : 0
      /* And down from the top, for a pet carried up to the top of the room. */
      const down = rect.top < margin ? margin - rect.top : rect.bottom > bottom ? bottom - rect.bottom : 0
      element.style.transform = next || down ? `translate(${next}px, ${down}px)` : ''
      setShift(next)
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [ref, key, margin])

  return shift
}
