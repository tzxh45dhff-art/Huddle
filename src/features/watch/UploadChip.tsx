import { CheckCircle2, Loader2, TriangleAlert, X } from 'lucide-react'

import { dismissUpload, useUpload } from '@/features/watch/uploadJobs'

/**
 * Where an upload is, on every screen.
 *
 * Without this, leaving the Watch panel left no sign that a film was still
 * going up — which reads, reasonably, as "it stopped".
 */
export function UploadChip() {
  const job = useUpload()
  if (!job) return null

  const percent = Math.round(job.fraction * 100)

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed left-[max(1rem,env(safe-area-inset-left,0px))] bottom-[max(1rem,env(safe-area-inset-bottom,0px))] z-[90] flex w-[min(22rem,calc(100vw-2rem))] items-center gap-3 rounded-2xl border border-white/10 bg-abyss/95 px-4 py-3 text-chalk shadow-[0_18px_40px_-18px_rgba(0,0,0,0.9)]"
    >
      {job.status === 'sending' && <Loader2 aria-hidden className="size-4 shrink-0 animate-spin text-signal-bright" />}
      {job.status === 'done' && <CheckCircle2 aria-hidden className="size-4 shrink-0 text-emerald-400" />}
      {job.status === 'failed' && <TriangleAlert aria-hidden className="size-4 shrink-0 text-signal-bright" />}

      <div className="min-w-0 flex-1">
        <p className="truncate text-[0.82rem] font-medium">
          {job.status === 'sending' && `Uploading ${job.name}`}
          {job.status === 'done' && `${job.name} is in Up next`}
          {job.status === 'failed' && 'Upload failed'}
        </p>
        <p className="truncate text-[0.74rem] text-mist">
          {job.status === 'sending' && `${percent}% · keep this tab open`}
          {job.status === 'done' && 'It may say "Getting this ready" for a bit.'}
          {job.status === 'failed' && job.error}
        </p>
        {job.status === 'sending' && (
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-signal transition-[width] duration-300" style={{ width: `${percent}%` }} />
          </div>
        )}
      </div>

      {job.status !== 'sending' && (
        <button type="button" aria-label="Dismiss" onClick={dismissUpload} className="grid size-7 shrink-0 place-items-center rounded-full text-mist hover:bg-white/10 hover:text-chalk">
          <X aria-hidden className="size-4" />
        </button>
      )}
    </div>
  )
}
