import { ANSWERS, GUESSES } from './wordle.words.js'
import { byFreshness, type Ctx, type GameDef, type Player } from './engine.js'

/**
 * Wordle, as a race.
 *
 * Everyone gets the same secret five-letter word and their own six tries.
 * While a round is on, you see your own letters and only the colours of
 * everyone else's rows — enough to feel the pressure, never enough to copy.
 *
 * The first person to find the word wins the round on the spot: everyone's
 * screen shows who got it, in how many tries, and the scores, then the next
 * word comes up. If nobody finds it — everyone out of tries, or the clock —
 * the word is shown and nobody scores. Fewer tries scores more, so a sharp
 * solve beats a lucky one. Played alone it is plain Wordle with a clock.
 */

/** One letter per position: 2 right place, 1 in the word elsewhere, 0 not in it. */
export type Marks = string

type Board = { guesses: string[]; marks: Marks[]; solvedAt: number | null }

export type Wordle = {
  players: Player[]
  scores: Record<string, number>
  round: number
  rounds: number
  phase: 'play' | 'reveal' | 'over'
  /** Secret until the reveal. */
  word: string
  boards: Record<string, Board>
  /** Who solved this round, first first. */
  solved: string[]
  roundSeconds: number
  deadline: number | null
  deck: string[]
  played: string[]
  /** Each finished round: who won it, in how many tries, for how much — for the round screen and the end. */
  history: { word: string; winner: string | null; tries: number | null; points: number }[]
}

type Options = { rounds: number; roundSeconds: number }

export const TRIES = 6
const REVEAL_MS = 8000

/** What finding the word is worth: more for fewer tries. */
export const pointsFor = (tries: number) => 100 + (TRIES - tries) * 25

/** Colours for one guess, counting repeated letters the way Wordle does. */
export function mark(guess: string, word: string): Marks {
  const out = [0, 0, 0, 0, 0]
  const left: Record<string, number> = {}
  for (let i = 0; i < 5; i++) {
    if (guess[i] === word[i]) out[i] = 2
    else left[word[i]!] = (left[word[i]!] ?? 0) + 1
  }
  for (let i = 0; i < 5; i++) {
    if (out[i] === 2) continue
    const ch = guess[i]!
    if (left[ch]) {
      out[i] = 1
      left[ch] -= 1
    }
  }
  return out.join('')
}

const finished = (board: Board) => board.solvedAt !== null || board.guesses.length >= TRIES
const emptyBoard = (): Board => ({ guesses: [], marks: [], solvedAt: null })

function deal(state: Wordle, ctx: Ctx) {
  if (state.deck.length === 0) state.deck = byFreshness(ANSWERS, (w) => w, { ...ctx, seen: new Set([...(ctx.seen ?? []), ...state.played]) }).reverse()
  state.word = state.deck.pop()!
  state.played.push(state.word)
  state.boards = Object.fromEntries(state.players.map((p) => [p.id, emptyBoard()]))
  state.solved = []
  state.phase = 'play'
  state.deadline = ctx.now() + state.roundSeconds * 1000
  ctx.clearSchedule()
  ctx.schedule(state.roundSeconds * 1000, 'timeup', { round: state.round })
}

function reveal(state: Wordle, ctx: Ctx, winner: string | null = null) {
  const tries = winner ? (state.boards[winner]?.guesses.length ?? null) : null
  state.history.push({ word: state.word, winner, tries, points: tries ? pointsFor(tries) : 0 })
  state.phase = 'reveal'
  state.deadline = ctx.now() + REVEAL_MS
  ctx.clearSchedule()
  ctx.schedule(REVEAL_MS, 'next', { round: state.round })
}

export const wordle: GameDef<Wordle, Options> = {
  id: 'wordle',
  label: 'Wordle',
  minPlayers: 1,
  maxPlayers: 12,

  options(raw) {
    const body = (raw ?? {}) as { rounds?: unknown; roundSeconds?: unknown }
    const rounds = [1, 3, 5].includes(body.rounds as number) ? (body.rounds as number) : 3
    const roundSeconds = [120, 180, 300].includes(body.roundSeconds as number) ? (body.roundSeconds as number) : 180
    return { rounds, roundSeconds }
  },

  start(players, { rounds, roundSeconds }, ctx) {
    const state: Wordle = {
      players,
      scores: Object.fromEntries(players.map((p) => [p.id, 0])),
      round: 0,
      rounds,
      phase: 'play',
      word: '',
      boards: {},
      solved: [],
      roundSeconds,
      deadline: null,
      deck: [],
      played: [],
      history: [],
    }
    deal(state, ctx)
    return state
  },

  act(prev, by, action, payload, ctx) {
    const state: Wordle = structuredClone(prev)
    const playing = state.players.some((p) => p.id === by?.id)

    if (action === 'end') {
      if (!playing) return { error: 'Only players can end the game' }
      ctx.clearSchedule()
      if (state.phase === 'play') reveal(state, ctx)
      ctx.clearSchedule()
      state.phase = 'over'
      state.deadline = null
      return state
    }

    if (by === null) {
      if (payload.round !== state.round) return prev
      if (action === 'timeup' && state.phase === 'play') {
        reveal(state, ctx)
        return state
      }
      if (action === 'next' && state.phase === 'reveal') {
        state.round += 1
        if (state.round >= state.rounds) {
          state.phase = 'over'
          state.deadline = null
          return state
        }
        deal(state, ctx)
        return state
      }
      return prev
    }

    if (action !== 'guess') return { error: 'Unknown move' }
    if (state.phase !== 'play') return { error: 'Wait for the next word' }
    if (!playing) return { error: 'Join the game to play' }
    const board = (state.boards[by.id] ??= emptyBoard())
    if (finished(board)) return { error: board.solvedAt !== null ? 'You’ve got it — wait for the others' : 'No tries left this round' }

    const guess = typeof payload.word === 'string' ? payload.word.trim().toLowerCase() : ''
    if (!/^[a-z]{5}$/.test(guess)) return { error: 'Five letters, please' }
    if (!GUESSES.has(guess)) return { error: 'Not in the word list' }
    if (board.guesses.includes(guess)) return { error: 'You’ve tried that one' }

    const marks = mark(guess, state.word)
    board.guesses.push(guess)
    board.marks.push(marks)
    if (marks === '22222') {
      /* First to find it takes the round, and the round ends for everyone. */
      board.solvedAt = ctx.now()
      state.solved.push(by.id)
      state.scores[by.id] = (state.scores[by.id] ?? 0) + pointsFor(board.guesses.length)
      reveal(state, ctx, by.id)
      return state
    }

    if (state.players.every((p) => finished(state.boards[p.id] ?? emptyBoard()))) reveal(state, ctx)
    return state
  },

  view(state, viewer) {
    const { deck: _deck, played: _played, word, boards, ...rest } = state
    const open = state.phase !== 'play'
    return {
      ...rest,
      word: open ? word : null,
      boards: Object.fromEntries(
        Object.entries(boards).map(([id, board]) => [
          id,
          {
            /* Your own letters, always; everyone's once the word is out. Otherwise only colours. */
            guesses: open || id === viewer ? board.guesses : null,
            marks: board.marks,
            solved: board.solvedAt !== null,
          },
        ]),
      ),
    }
  },

  join(state, player) {
    if (state.players.some((p) => p.id === player.id) || state.players.length >= 12 || state.phase === 'over') return null
    return {
      ...state,
      players: [...state.players, player],
      scores: { ...state.scores, [player.id]: 0 },
      boards: { ...state.boards, [player.id]: emptyBoard() },
    }
  },

  /* Their board goes with them; if everyone left was only waiting on them, the word comes out now. */
  leave(prev, playerId, ctx) {
    if (!prev.players.some((p) => p.id === playerId) || prev.phase === 'over') return null
    const state: Wordle = structuredClone(prev)
    state.players = state.players.filter((p) => p.id !== playerId)
    delete state.boards[playerId]
    if (state.players.length === 0) {
      ctx.clearSchedule()
      state.phase = 'over'
      state.deadline = null
      return state
    }
    if (state.phase === 'play' && state.players.every((p) => finished(state.boards[p.id] ?? emptyBoard()))) reveal(state, ctx)
    return state
  },

  used: (state) => state.played,

  over(state) {
    if (state.phase !== 'over' || state.history.length === 0) return null
    const ranked = state.players.map((p) => ({ id: p.id, name: p.name, score: state.scores[p.id] ?? 0 })).sort((a, b) => b.score - a.score)
    return { summary: { players: ranked, winner: ranked[0]?.score ? ranked[0].name : null, words: state.history.map((h) => h.word) } }
  },
}
