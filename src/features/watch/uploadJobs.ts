import { useSyncExternalStore } from 'react'

import * as watchApi from '@/features/watch/api'

/**
 * An upload that outlives the screen it was started on.
 *
 * The request used to belong to the Watch panel: its progress lived in that
 * panel's state, so walking back to the hub made the upload look like it had
 * vanished — nothing on screen said it was still going, nobody knew whether to
 * wait, and reloading the page killed it without a word. The request itself
 * was never cancelled; it was just invisible.
 *
 * Held here, outside React, so the whole app can show it, and so the finished
 * film is added to the room's queue by this module and not by a component that
 * may no longer exist.
 */

export type UploadJob = {
  id: number
  roomId: string
  name: string
  fraction: number
  status: 'sending' | 'done' | 'failed'
  error?: string
}

let job: UploadJob | null = null
let counter = 0
let clearTimer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

function set(next: UploadJob | null) {
  job = next
  for (const listener of listeners) listener()
}

/** Closing the tab mid-upload throws the bytes away, so ask first. */
function warnBeforeLeaving(event: BeforeUnloadEvent) {
  event.preventDefault()
}

export const currentUpload = () => job

export function dismissUpload() {
  clearTimeout(clearTimer)
  if (job && job.status !== 'sending') set(null)
}

export function useUpload() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => job,
  )
}

/**
 * Send a film and add it to the room's queue when it lands.
 *
 * Resolves with the new queue so a panel that is still open can put it on
 * straight away; a panel that has been closed simply ignores the answer, and
 * the film is in "Up next" either way.
 */
export async function startUpload(roomId: string, file: File): Promise<watchApi.Queued> {
  if (job?.status === 'sending') {
    throw new Error('An upload is still going. Wait for it to finish first.')
  }
  clearTimeout(clearTimer)

  const mine: UploadJob = { id: ++counter, roomId, name: file.name, fraction: 0, status: 'sending' }
  set(mine)
  window.addEventListener('beforeunload', warnBeforeLeaving)

  try {
    const resolved = await watchApi.uploadVideo(roomId, file, (fraction) => {
      if (job?.id === mine.id) set({ ...mine, fraction })
    })
    const queued = await watchApi.addToQueue(roomId, resolved)
    set({ ...mine, fraction: 1, status: 'done' })
    clearTimer = setTimeout(dismissUpload, 8000)
    return queued
  } catch (error) {
    set({
      ...mine,
      status: 'failed',
      error: error instanceof Error ? error.message : 'Could not upload this video.',
    })
    throw error
  } finally {
    window.removeEventListener('beforeunload', warnBeforeLeaving)
  }
}
