import { useEffect, useRef, useState } from 'react'
import { BookOpen, Check, ChevronDown, Loader2, Plus, X } from 'lucide-react'

import * as studyApi from '@/features/study/api'
import { cn } from '@/lib/utils'

/**
 * Which subject the page is about.
 *
 * In the header rather than in a pane, because it governs all of them — every
 * list below is scoped to whatever is selected here, and a control that
 * changes seven panes at once should not be buried in one of them.
 */
export function SubjectBar({
  roomId,
  subjects,
  activeId,
  onPick,
  onChanged,
}: {
  roomId: string
  subjects: studyApi.Subject[] | null
  activeId: string | null
  onPick: (id: string) => void
  onChanged: () => void
}) {
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim() || busy) return

    setBusy(true)
    setError(null)
    try {
      await studyApi.createSubject(roomId, { name: name.trim(), code: code.trim() || undefined })
      setName('')
      setCode('')
      setAdding(false)
      onChanged()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That did not work.')
    } finally {
      setBusy(false)
    }
  }

  if (adding) {
    return (
      <form onSubmit={submit} className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <input
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Subject name"
          maxLength={120}
          className="study-field min-w-0 flex-1"
        />
        <input
          value={code}
          onChange={(event) => setCode(event.target.value)}
          placeholder="Code (optional)"
          maxLength={40}
          className="study-field w-36 shrink-0"
        />
        <button
          type="submit"
          disabled={busy || !name.trim()}
          aria-label="Add subject"
          className="study-btn study-btn-primary size-9 shrink-0 px-0"
        >
          {busy ? (
            <Loader2 aria-hidden className="size-4 animate-spin" />
          ) : (
            <Check aria-hidden className="size-4" />
          )}
        </button>
        <button
          type="button"
          onClick={() => {
            setAdding(false)
            setError(null)
          }}
          aria-label="Cancel"
          className="study-btn size-9 shrink-0 px-0"
        >
          <X aria-hidden className="size-4" />
        </button>
        {error && (
          <p role="alert" className="w-full text-[0.76rem] text-[var(--study-bad)]">
            {error}
          </p>
        )}
      </form>
    )
  }

  return (
    <>
      <SubjectMenu subjects={subjects} activeId={activeId} onPick={onPick} onAdd={() => setAdding(true)} />
    <div data-lenis-prevent className="hidden min-w-0 flex-1 items-center gap-1.5 overflow-x-auto sm:flex">
      <BookOpen aria-hidden className="hidden size-4 shrink-0 text-[var(--study-faint)] sm:block" />

      {subjects === null ? (
        <span className="text-[0.78rem] text-[var(--study-faint)]">Loading…</span>
      ) : (
        subjects.map((subject) => {
          const active = subject.id === activeId
          return (
            <button
              key={subject.id}
              type="button"
              onClick={() => onPick(subject.id)}
              aria-pressed={active}
              className={cn(
                'flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 text-[0.8rem] outline-none transition-colors duration-200',
                active
                  ? 'bg-[var(--study-card-strong)] text-[var(--study-text)]'
                  : 'text-[var(--study-soft)] hover:bg-[var(--study-card)] hover:text-[var(--study-text)]',
              )}
            >
              {/* A long name ends in … rather than being sliced off by the buttons beside it. */}
              <span className="max-w-[28vw] truncate sm:max-w-[18rem]" title={subject.name}>{subject.name}</span>
              {subject.code && (
                <span className="whitespace-nowrap text-[0.68rem] text-[var(--study-faint)]">
                  {subject.code}
                </span>
              )}
              {/* A subject that has read its syllabus knows what it covers,
                  which changes what every generator below will produce —
                  worth showing rather than leaving to be discovered. */}
              {subject.hasSyllabus && (
                <span
                  aria-label="Syllabus read"
                  title="Syllabus read"
                  className="size-1.5 shrink-0 rounded-full bg-[var(--study-accent)]"
                />
              )}
            </button>
          )
        })
      )}

      <button
        type="button"
        onClick={() => setAdding(true)}
        aria-label="Add a subject"
        /* Stays in view however many subjects the row has to scroll through. */
        className="sticky right-0 grid size-7 shrink-0 place-items-center rounded-full bg-[var(--study-bg)] text-[var(--study-faint)] outline-none transition-colors hover:bg-[var(--study-card)] hover:text-[var(--study-text)]"
      >
        <Plus aria-hidden className="size-4" />
      </button>
    </div>
    </>
  )
}

/**
 * The same choice on a phone: one button naming the subject, opening a list.
 *
 * A row of chips beside the header's buttons left room for about one name on
 * a phone, and the rest scrolled out of sight sideways where nobody looks.
 */
function SubjectMenu({
  subjects,
  activeId,
  onPick,
  onAdd,
}: {
  subjects: studyApi.Subject[] | null
  activeId: string | null
  onPick: (id: string) => void
  onAdd: () => void
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const active = subjects?.find((subject) => subject.id === activeId) ?? null

  useEffect(() => {
    if (!open) return
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', key)
    }
  }, [open])

  if (subjects !== null && subjects.length === 0) {
    return (
      <button
        type="button"
        onClick={onAdd}
        className="study-btn h-9 min-w-0 gap-1.5 px-3 text-[0.8rem] sm:hidden"
      >
        <Plus aria-hidden className="size-4 shrink-0" />
        Add a subject
      </button>
    )
  }

  return (
    <div ref={root} className="relative min-w-0 flex-1 sm:hidden">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={subjects === null}
        className="flex h-9 max-w-full items-center gap-2 rounded-full bg-[var(--study-card)] pl-3 pr-2.5 text-[0.82rem] text-[var(--study-text)] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--study-accent)]"
      >
        <BookOpen aria-hidden className="size-3.5 shrink-0 text-[var(--study-faint)]" />
        <span className="truncate">{subjects === null ? 'Loading…' : (active?.name ?? 'Pick a subject')}</span>
        <ChevronDown
          aria-hidden
          className={cn('size-4 shrink-0 text-[var(--study-faint)] transition-transform duration-200', open && 'rotate-180')}
        />
      </button>

      {open && subjects && (
        <div
          role="listbox"
          aria-label="Subjects"
          data-lenis-prevent
          className="absolute left-0 top-full z-40 mt-2 max-h-[60vh] w-[min(18rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-[var(--study-line)] bg-[var(--study-bg)] p-1.5 shadow-[0_18px_48px_-12px_rgba(0,0,0,0.55)]"
        >
          {subjects.map((subject) => {
            const selected = subject.id === activeId
            return (
              <button
                key={subject.id}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onPick(subject.id)
                  setOpen(false)
                }}
                className={cn(
                  'flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-[0.86rem] outline-none transition-colors',
                  selected
                    ? 'bg-[var(--study-card-strong)] text-[var(--study-text)]'
                    : 'text-[var(--study-soft)] hover:bg-[var(--study-card)] focus-visible:bg-[var(--study-card)]',
                )}
              >
                <span className="min-w-0 flex-1 truncate">{subject.name}</span>
                {subject.code && <span className="shrink-0 text-[0.7rem] text-[var(--study-faint)]">{subject.code}</span>}
                {subject.hasSyllabus && (
                  <span aria-label="Syllabus read" className="size-1.5 shrink-0 rounded-full bg-[var(--study-accent)]" />
                )}
                {selected && <Check aria-hidden className="size-4 shrink-0 text-[var(--study-accent)]" />}
              </button>
            )
          })}
          <div className="my-1 h-px bg-[var(--study-line)]" />
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              onAdd()
            }}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-[0.86rem] text-[var(--study-soft)] outline-none transition-colors hover:bg-[var(--study-card)] focus-visible:bg-[var(--study-card)]"
          >
            <Plus aria-hidden className="size-4" />
            Add a subject
          </button>
        </div>
      )}
    </div>
  )
}
