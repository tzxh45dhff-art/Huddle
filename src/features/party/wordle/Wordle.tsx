import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'

import { remaining, type PartyState } from '@/features/party/useParty'
import { cn } from '@/lib/utils'
import './wordle.css'

/**
 * Wordle on screen. Your own board in the middle with a keyboard under it;
 * everyone else as small colour-only boards, so you can watch them close in
 * without seeing a single letter. Rows flip in when the server has marked
 * them — the colours always come from the server, never from a guess here.
 */

type Person = { id: string; name: string }
type Board = { guesses: string[] | null; marks: string[]; solved: boolean }

export type WordleView = {
  players: Person[]
  scores: Record<string, number>
  round: number
  rounds: number
  phase: 'play' | 'reveal' | 'over'
  word: string | null
  boards: Record<string, Board>
  solved: string[]
  roundSeconds: number
  deadline: number | null
  history: { word: string; winner: string | null; tries: number | null; points: number }[]
}

type Reply = { ok?: boolean; error?: string }

const TRIES = 6
const KEYS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm']

function Chips({ label, values, value, onChange, format }: { label: string; values: number[]; value: number; onChange: (v: number) => void; format: (v: number) => string }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <span className="wd-eyebrow">{label}</span>
      <div className="wd-chips" role="radiogroup" aria-label={label}>
        {values.map((v) => (
          <button key={v} type="button" role="radio" aria-checked={v === value} className="wd-chip" onClick={() => onChange(v)}>
            {format(v)}
          </button>
        ))}
      </div>
    </div>
  )
}

/** A word laid out in finished tiles — the title, the answer, the words played. */
function Tiles({ word, marks, size = 'md' }: { word: string; marks?: string; size?: 'sm' | 'md' }) {
  return (
    <div className="wd-row" style={size === 'sm' ? ({ '--wd-tile': '2.1rem' } as React.CSSProperties) : undefined} aria-label={word.toUpperCase()}>
      {[...word].map((ch, i) => (
        <span key={i} className={cn('wd-tile flip', `m${marks?.[i] ?? '2'}`)} style={{ '--i': i } as React.CSSProperties} aria-hidden>
          {ch}
        </span>
      ))}
    </div>
  )
}

/** Who found the word, for how much, and where everyone stands — then the next word. */
function RoundResult({ view, selfId, left }: { view: WordleView; selfId: string | undefined; left: number }) {
  const result = view.history.at(-1)
  if (!result) return null
  const winner = view.players.find((p) => p.id === result.winner)
  const mine = winner?.id === selfId
  const last = view.round + 1 >= view.rounds
  const ranked = [...view.players].sort((x, y) => (view.scores[y.id] ?? 0) - (view.scores[x.id] ?? 0))
  const seconds = Math.ceil(left / 1000)
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="wd-veil absolute inset-0 z-20 flex items-center justify-center p-4"
      role="status"
      aria-live="polite"
    >
      <motion.div
        initial={{ y: 24, scale: 0.96 }}
        animate={{ y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 320, damping: 26 }}
        className="wd-card flex w-full max-w-[26rem] flex-col items-center px-6 pb-6 pt-7 text-center"
      >
        <p className="wd-eyebrow">Word {view.round + 1} of {view.rounds}</p>
        <h3 className={cn('wd-display mt-2 text-[clamp(1.7rem,6vw,2.2rem)] font-extrabold', winner ? 'text-[var(--wd-ink)]' : 'text-[var(--wd-mute)]')}>
          {winner ? (mine ? 'You got it!' : `${winner.name} got it!`) : 'Nobody got it'}
        </h3>
        {winner && result.tries ? (
          <p className="mt-1.5 text-[0.95rem] font-semibold text-[var(--wd-mute)]">
            in {result.tries} {result.tries === 1 ? 'try' : 'tries'}
            <span className="ml-2 rounded-full bg-[var(--wd-hit)] px-2.5 py-0.5 text-[0.85rem] font-extrabold text-[var(--wd-hit-ink)]">+{result.points}</span>
          </p>
        ) : (
          <p className="mt-1.5 text-[0.95rem] font-semibold text-[var(--wd-mute)]">The word was</p>
        )}
        <div className="mt-5">
          <Tiles word={result.word} />
        </div>
        <ol className="mt-6 w-full divide-y divide-[var(--wd-line)] overflow-hidden rounded-2xl bg-[var(--wd-bg)] text-left">
          {ranked.slice(0, 6).map((p, i) => (
            <li key={p.id} className={cn('flex items-center justify-between gap-3 px-4 py-2.5', p.id === result.winner && 'bg-[var(--wd-raised)]')}>
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="w-4 text-center text-[0.78rem] font-bold tabular-nums text-[var(--wd-mute)]">{i + 1}</span>
                <span className={cn('truncate text-[0.9rem] font-semibold', p.id === selfId && 'text-[var(--wd-you)]')}>{p.id === selfId ? 'You' : p.name}</span>
                {p.id === result.winner && <span className="rounded-full bg-[var(--wd-hit)] px-2 text-[0.7rem] font-extrabold text-[var(--wd-hit-ink)]">+{result.points}</span>}
              </span>
              <span className="wd-display text-[1rem] font-extrabold tabular-nums">{view.scores[p.id] ?? 0}</span>
            </li>
          ))}
        </ol>
        <div className="mt-5 w-full">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--wd-raised)]" aria-hidden>
            <div className="wd-timebar h-full rounded-full bg-[var(--wd-near)]" style={{ transform: `scaleX(${Math.min(1, left / 8000)})` }} />
          </div>
          <p className="mt-2 text-[0.82rem] font-semibold text-[var(--wd-mute)]">
            {last ? 'Final scores' : 'Next word'} in {seconds}
          </p>
        </div>
      </motion.div>
    </motion.div>
  )
}

export function WordleSetup({ error, onStart }: { error: string | null; onStart: (options: { rounds: number; roundSeconds: number }) => void }) {
  const [rounds, setRounds] = useState(3)
  const [seconds, setSeconds] = useState(180)
  return (
    <div className="wd flex min-h-full flex-col items-center px-5 pb-12 pt-8 text-center">
      <Tiles word="words" marks="21202" />
      <h2 className="wd-display mt-8 text-[clamp(2rem,4.6vw,2.9rem)] font-extrabold text-balance">Same word. Six tries. Go.</h2>
      <p className="mt-3 max-w-md text-[0.95rem] leading-relaxed text-[var(--wd-mute)]">
        Everyone races to find the same five-letter word. You see how close the others are, but never their letters.
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-6">
        <Chips label="Words" values={[1, 3, 5]} value={rounds} onChange={setRounds} format={String} />
        <Chips label="Time per word" values={[120, 180, 300]} value={seconds} onChange={setSeconds} format={(v) => `${v / 60} min`} />
      </div>
      {error && (
        <p role="alert" className="mt-5 text-[0.85rem] font-semibold text-[var(--wd-accent)]">
          {error}
        </p>
      )}
      <button type="button" className="wd-btn primary mt-9" onClick={() => onStart({ rounds, roundSeconds: seconds })}>
        Start Wordle
      </button>
      <div className="mt-10 flex flex-wrap justify-center gap-x-6 gap-y-2 text-[0.8rem] text-[var(--wd-mute)]">
        <span className="flex items-center gap-2"><i className="inline-block size-3 rounded-[4px] bg-[var(--wd-hit)]" />Right letter, right spot</span>
        <span className="flex items-center gap-2"><i className="inline-block size-3 rounded-[4px] bg-[var(--wd-near)]" />In the word, wrong spot</span>
        <span className="flex items-center gap-2"><i className="inline-block size-3 rounded-[4px] bg-[var(--wd-miss)]" />Not in the word</span>
      </div>
    </div>
  )
}

export function WordleTable({
  party,
  selfId,
  error,
  act,
  onJoin,
  onRematch,
  onLeaveTable,
}: {
  party: PartyState<WordleView>
  selfId: string | undefined
  error: string | null
  act: (action: string, payload?: Record<string, unknown>) => Promise<Reply>
  onJoin: () => void
  onRematch: () => void
  onLeaveTable: () => void
}) {
  const view = party.view
  const me = selfId ? view.boards[selfId] : undefined
  const playing = !!me
  const guesses = useMemo(() => me?.guesses ?? [], [me?.guesses])
  const done = !!me && (me.solved || guesses.length >= TRIES)
  const canType = view.phase === 'play' && playing && !done

  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState(false)
  const [shake, setShake] = useState(0)
  const [toast, setToast] = useState<string | null>(null)

  /* A new word clears whatever was half-typed. */
  useEffect(() => setDraft(''), [view.round])

  /* Rows already on the board when this screen opened don't flip again. */
  const settled = useRef<{ round: number; rows: number }>({ round: view.round, rows: guesses.length })
  if (settled.current.round !== view.round) settled.current = { round: view.round, rows: 0 }

  const say = useCallback((message: string) => {
    setToast(message)
    setShake((n) => n + 1)
  }, [])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 1800)
    return () => clearTimeout(timer)
  }, [toast])

  const submit = useCallback(async () => {
    if (!canType || pending) return
    if (draft.length < 5) return say('Five letters, please')
    setPending(true)
    const reply = await act('guess', { word: draft })
    setPending(false)
    if (reply.error) say(reply.error)
    else setDraft('')
  }, [act, canType, draft, pending, say])

  const press = useCallback(
    (key: string) => {
      if (!canType || pending) return
      if (key === 'enter') void submit()
      else if (key === 'back') setDraft((d) => d.slice(0, -1))
      else if (/^[a-z]$/.test(key)) setDraft((d) => (d.length < 5 ? d + key : d))
    },
    [canType, pending, submit],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      /* Typing in the room chat is not a guess. */
      const target = e.target as HTMLElement | null
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
      const key = e.key === 'Enter' ? 'enter' : e.key === 'Backspace' ? 'back' : e.key.toLowerCase()
      if (key === 'enter' || key === 'back' || /^[a-z]$/.test(key)) {
        e.preventDefault()
        press(key)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [press])

  /* The best thing each letter has been, for the keyboard. */
  const keyMarks = useMemo(() => {
    const best: Record<string, number> = {}
    guesses.forEach((g, row) => [...g].forEach((ch, i) => (best[ch] = Math.max(best[ch] ?? -1, Number(me?.marks[row]?.[i] ?? 0)))))
    return best
  }, [guesses, me?.marks])

  const [left, setLeft] = useState(() => remaining(party, view.deadline))
  useEffect(() => {
    const tick = () => setLeft(remaining(party, view.deadline))
    tick()
    const timer = setInterval(tick, 250)
    return () => clearInterval(timer)
  }, [party, view.deadline])
  const clock = `${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}`
  const others = view.players.filter((p) => p.id !== selfId)
  const nameOf = (p: Person) => (p.id === selfId ? 'You' : p.name)

  if (view.phase === 'over') {
    const ranked = [...view.players].sort((a, b) => (view.scores[b.id] ?? 0) - (view.scores[a.id] ?? 0))
    return (
      <div className="wd flex min-h-full flex-col items-center px-5 pb-12 pt-8 text-center">
        <p className="wd-eyebrow">Final scores</p>
        <h2 className="wd-display mt-2 text-[clamp(1.9rem,4vw,2.6rem)] font-extrabold">
          {ranked[0] && (view.scores[ranked[0].id] ?? 0) > 0 ? `${nameOf(ranked[0])} ${ranked[0].id === selfId ? 'win' : 'wins'}!` : 'Tough words.'}
        </h2>
        <ol className="wd-card mt-7 w-full max-w-sm divide-y divide-[var(--wd-line)] overflow-hidden text-left">
          {ranked.map((p, i) => (
            <motion.li
              key={p.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.08 * i }}
              className={cn('flex items-center justify-between gap-3 px-5 py-3.5', i === 0 && 'bg-[var(--wd-raised)]')}
            >
              <span className="flex min-w-0 items-center gap-3">
                <span className={cn('grid size-7 shrink-0 place-items-center rounded-full text-[0.75rem] font-extrabold', i === 0 ? 'bg-[var(--wd-near)] text-[var(--wd-near-ink)]' : 'bg-[var(--wd-miss)]')}>{i + 1}</span>
                <span className={cn('truncate font-semibold', p.id === selfId && 'text-[var(--wd-you)]')}>{nameOf(p)}</span>
              </span>
              <span className="wd-display text-[1.15rem] font-extrabold tabular-nums">{view.scores[p.id] ?? 0}</span>
            </motion.li>
          ))}
        </ol>
        <p className="wd-eyebrow mt-9">The words</p>
        <div className="mt-3 flex flex-col items-center gap-2">
          {view.history.map((h) => (
            <Tiles key={h.word} word={h.word} size="sm" />
          ))}
        </div>
        <div className="mt-9 flex flex-wrap justify-center gap-3">
          <button type="button" className="wd-btn primary" onClick={onRematch}>Play again</button>
          <button type="button" className="wd-btn quiet" onClick={onLeaveTable}>Back to games</button>
        </div>
      </div>
    )
  }

  const reveal = view.phase === 'reveal'

  return (
    <div className="wd relative flex min-h-full flex-col items-center px-4 pb-5 pt-3">
      {/* Round, clock, score */}
      <div className="flex w-full max-w-[44rem] items-center justify-between gap-3">
        <span className="wd-eyebrow">Word {view.round + 1} of {view.rounds}</span>
        <span
          role="timer"
          aria-label={reveal ? 'Round over' : `${Math.ceil(left / 1000)} seconds left`}
          className={cn(
            'rounded-full px-3.5 py-1 text-[0.9rem] font-bold tabular-nums transition-colors',
            reveal ? 'bg-[var(--wd-raised)] text-[var(--wd-mute)]' : left <= 20000 ? 'bg-[var(--wd-accent)] text-[var(--wd-accent-ink)]' : 'bg-[var(--wd-raised)]',
          )}
        >
          {reveal ? 'Time' : clock}
        </span>
        <span className="text-[0.85rem] font-semibold text-[var(--wd-mute)]">
          <span className="wd-display text-[1.05rem] font-extrabold text-[var(--wd-ink)] tabular-nums">{selfId ? (view.scores[selfId] ?? 0) : 0}</span> pts
        </span>
      </div>

      {/* Everyone else, colours only */}
      {others.length > 0 && (
        <div className="mt-3 flex w-full max-w-[44rem] gap-2.5 overflow-x-auto pb-1" data-lenis-prevent>
          {others.map((p) => {
            const board = view.boards[p.id]
            const rows = board?.marks ?? []
            const status = !board ? 'Watching' : board.solved ? `Got it in ${rows.length}` : rows.length >= TRIES ? 'Out of tries' : `${rows.length}/${TRIES}`
            return (
              <div key={p.id} className={cn('wd-card flex shrink-0 items-center gap-3 px-3 py-2.5', board?.solved && 'ring-2 ring-[var(--wd-hit)]')}>
                <div className={cn('wd-mini', reveal && board?.guesses && 'open')} aria-hidden>
                  {Array.from({ length: TRIES * 5 }, (_, k) => {
                    const row = Math.floor(k / 5)
                    const m = rows[row]?.[k % 5]
                    return (
                      <span key={k} className={m !== undefined ? `m${m}` : undefined}>
                        {reveal ? board?.guesses?.[row]?.[k % 5] : null}
                      </span>
                    )
                  })}
                </div>
                <div className="min-w-0 text-left">
                  <p className="max-w-[7rem] truncate text-[0.82rem] font-semibold">{p.name}</p>
                  <p className={cn('text-[0.72rem] font-semibold', board?.solved ? 'text-[var(--wd-hit)]' : 'text-[var(--wd-mute)]')}>{status}</p>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Your board */}
      <div className="my-auto flex flex-col items-center gap-[0.4rem] py-4" aria-label="Your board">
        {Array.from({ length: TRIES }, (_, row) => {
          const word = guesses[row]
          const marks = me?.marks[row]
          const current = row === guesses.length && canType
          const letters = word ?? (current ? draft : '')
          const fresh = !!word && row >= settled.current.rows
          const won = !!marks && marks === '22222' && fresh
          return (
            <div
              key={`${view.round}-${row}-${current ? shake : 0}`}
              className={cn('wd-row', current && shake > 0 && 'shake', current && pending && 'pending', won && 'win')}
              aria-label={word ? `${word.toUpperCase()}: ${[...(marks ?? '')].map((m) => (m === '2' ? 'right' : m === '1' ? 'close' : 'no')).join(', ')}` : undefined}
            >
              {Array.from({ length: 5 }, (_, i) => (
                <span
                  key={i}
                  style={{ '--i': i } as React.CSSProperties}
                  className={cn('wd-tile', letters[i] && 'filled', marks && `m${marks[i]}`, fresh && 'flip')}
                >
                  {letters[i] ?? ''}
                </span>
              ))}
            </div>
          )
        })}
      </div>

      <AnimatePresence>
        {toast && (
          <div className="pointer-events-none absolute inset-x-0 top-24 z-10 flex justify-center">
            <motion.p role="alert" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="wd-toast">
              {toast}
            </motion.p>
          </div>
        )}
      </AnimatePresence>

      {/* The round's result, over everything, until the next word. */}
      <AnimatePresence>{reveal && <RoundResult view={view} selfId={selfId} left={left} />}</AnimatePresence>

      {/* Under the board: the keyboard, or why there isn't one. */}
      {reveal ? (
        <div className="h-[11rem]" aria-hidden />
      ) : !playing ? (
        <div className="wd-card flex w-full max-w-[31rem] flex-col items-center gap-3 px-5 py-5 text-center">
          <p className="text-[0.9rem] text-[var(--wd-mute)]">You’re watching this one.</p>
          <button type="button" className="wd-btn primary" onClick={onJoin}>Join in</button>
        </div>
      ) : done ? (
        <div className="wd-card w-full max-w-[31rem] px-5 py-5 text-center" role="status">
          <p className="wd-display text-[1.2rem] font-extrabold">Out of tries</p>
          <p className="mt-1 text-[0.85rem] text-[var(--wd-mute)]">Watch the others — first to find it takes the round.</p>
        </div>
      ) : (
        <div className="wd-keys" aria-label="Keyboard">
          {KEYS.map((row, r) => (
            <div key={row} className="wd-keyrow">
              {r === 2 && (
                <button type="button" className="wd-key wide" onClick={() => press('enter')} disabled={pending}>
                  Enter
                </button>
              )}
              {[...row].map((ch) => (
                <button key={ch} type="button" className={cn('wd-key', keyMarks[ch] !== undefined && `m${keyMarks[ch]}`)} onClick={() => press(ch)}>
                  {ch}
                </button>
              ))}
              {r === 2 && (
                <button type="button" className="wd-key wide" onClick={() => press('back')} aria-label="Delete letter">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="mx-auto">
                    <path d="M21 5H9l-7 7 7 7h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1Z" />
                    <path d="m17 9-6 6M11 9l6 6" />
                  </svg>
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {error && !toast && (
        <p role="alert" className="mt-3 text-[0.8rem] font-semibold text-[var(--wd-accent)]">
          {error}
        </p>
      )}
    </div>
  )
}
