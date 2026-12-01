import { useEffect, useRef, useState } from 'react'

import { apiUrl } from '@/lib/config'

/** One voice for the current line. A blocked autoplay retries on the next gesture. */
export function useNarrator(
  narration: { id: string; text: string; audio: string | null; ready: boolean } | null,
  { enabled, volume, paused = false }: { enabled: boolean; volume: number; paused?: boolean },
) {
  const audio = useRef<HTMLAudioElement | null>(null)
  const played = useRef(new Set<string>())
  const resume = useRef<(() => void) | null>(null)
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  const volumeRef = useRef(volume)
  volumeRef.current = volume
  const [speaking, setSpeaking] = useState(false)
  const id = narration?.id ?? null
  const source = narration?.ready ? narration.audio : null

  useEffect(() => {
    setSpeaking(false)
    if (!enabled || !id || !source || played.current.has(id)) return
    const element = new Audio(apiUrl(source))
    element.volume = volumeRef.current
    audio.current = element
    let disposed = false
    const clearRetry = () => {
      window.removeEventListener('pointerdown', play)
      window.removeEventListener('keydown', play)
    }
    function play() {
      if (disposed || pausedRef.current) return
      clearRetry()
      void element.play().catch(() => {
        if (disposed) return
        setSpeaking(false)
        // Only the current line retries; moving on removes these listeners.
        window.addEventListener('pointerdown', play, { once: true })
        window.addEventListener('keydown', play, { once: true })
      })
    }
    resume.current = play
    element.onplay = () => {
      if (disposed) return
      played.current.add(id)
      setSpeaking(true)
    }
    element.onended = () => { if (!disposed) setSpeaking(false) }
    element.onerror = () => { if (!disposed) { played.current.delete(id); setSpeaking(false) } }
    return () => {
      disposed = true
      clearRetry()
      element.pause()
      element.onplay = element.onended = element.onerror = null
      if (audio.current === element) { audio.current = null; resume.current = null }
    }
  }, [id, source, enabled])

  useEffect(() => {
    if (audio.current) audio.current.volume = volume
  }, [volume])

  useEffect(() => {
    if (paused) { audio.current?.pause(); setSpeaking(false) }
    else resume.current?.()
  }, [paused, id, source, enabled])

  return { speaking }
}
