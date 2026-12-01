/**
 * Somebody leaves mid-game: they come out of it, and the game keeps moving
 * for everyone else — a turn that was theirs passes on, a round that was only
 * waiting on them closes, and too few people left ends it.
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { Ctx, Player } from '../src/games/engine.js'
import { drawGame, type Draw } from '../src/games/draw.js'
import { knowMe, type KnowMe } from '../src/games/knowme.js'
import { mafia, type Mafia } from '../src/games/mafia.js'
import { platformer } from '../src/games/platformer.js'
import { type Quiz } from '../src/games/quiz.js'
import { trapDash } from '../src/games/trapdash.js'
import { trivia } from '../src/games/trivia.js'
import { truthDare, type TruthDare } from '../src/games/truthdare.js'
import { wordle, type Wordle } from '../src/games/wordle.js'

const ctx = (): Ctx => ({ now: () => 1000, random: () => 0, schedule: () => undefined, clearSchedule: () => undefined })
const a = { id: 'a', name: 'Aditi' }
const r = { id: 'r', name: 'Rohan' }
const m = { id: 'm', name: 'Meera' }
const ok = <S>(result: S | { error: string }): S => {
  if (typeof result === 'object' && result && 'error' in result) throw new Error((result as { error: string }).error)
  return result as S
}

describe('leaving mid-game', () => {
  it('wordle: their board goes, and a round only waiting on them is revealed', () => {
    let s = wordle.start([a, r], { rounds: 3, roundSeconds: 180 }, ctx())
    s.word = 'crane'
    for (const word of ['slate', 'pious', 'dwarf', 'thumb', 'glyph', 'mixed']) s = ok(wordle.act(s, a, 'guess', { word }, ctx())) as Wordle
    assert.equal(s.phase, 'play', 'Aditi is out of tries; the round waits on Rohan')
    s = wordle.leave!(s, 'r', ctx())!
    assert.deepEqual(s.players.map((p) => p.id), ['a'])
    assert.equal(s.boards.r, undefined)
    assert.equal(s.phase, 'reveal')
    assert.equal(wordle.leave!(s, 'nobody', ctx()), null)
    assert.equal(wordle.leave!(s, 'a', ctx())!.phase, 'over', 'nobody left')
  })

  it('know me: the person in the hot seat leaving moves on to the next person', () => {
    let s = knowMe.start([a, r, m], { perPerson: 3, answerSeconds: 30 }, ctx())
    assert.equal(s.turns, 9)
    s = knowMe.leave!(s, 'a', ctx())!
    assert.deepEqual(s.players.map((p) => p.id), ['r', 'm'])
    assert.equal(s.turn, 1)
    assert.equal(s.phase, 'answer')
    assert.equal(s.turns, 7, 'their two later turns are gone too')
    assert.equal(s.players[s.subject]!.id, 'r', 'whoever sat after them is next — nobody skipped')
  })

  it('know me: the last guess the table was waiting for leaving reveals it', () => {
    let s = knowMe.start([a, r, m], { perPerson: 3, answerSeconds: 30 }, ctx())
    s = ok(knowMe.act(s, a, 'answer', { option: 1 }, ctx())) as KnowMe
    s = ok(knowMe.act(s, r, 'answer', { option: 1 }, ctx())) as KnowMe
    s = knowMe.leave!(s, 'm', ctx())!
    assert.equal(s.phase, 'reveal')
    assert.equal(knowMe.leave!(s, 'r', ctx())!.phase, 'over', 'one person cannot play this')
  })

  it('truth or dare: an asker who leaves passes the bottle on; two is the least', () => {
    let s = truthDare.start([a, r, m], { decks: ['classic'], recent: [], fresh: [] }, ctx())
    s = ok(truthDare.act(s, a, 'spin', {}, ctx())) as TruthDare
    assert.notEqual(s.phase, 'spin')
    s = truthDare.leave!(s, 'a', ctx())!
    assert.equal(s.phase, 'spin')
    assert.equal(s.answerer, null)
    assert.equal(s.players[s.asker]!.id, 'r')
    assert.equal(truthDare.leave!(s, 'm', ctx())!.phase, 'over')
  })

  it('draw: a drawer who leaves ends their turn with the word shown', () => {
    let s = drawGame.start([a, r, m], { rounds: 1, drawSeconds: 60 }, ctx())
    s = ok(drawGame.act(s, a, 'pick', { index: 0 }, ctx())) as Draw
    assert.equal(s.phase, 'draw')
    s = drawGame.leave!(s, 'a', ctx())!
    assert.equal(s.phase, 'reveal')
    assert.equal(s.turns, 3, 'one round of three; their later turns go with them')
    assert.ok(s.feed.some((f) => f.text === 'Aditi left the game'))
    s = ok(drawGame.act(s, null, 'next', { turn: s.turn }, ctx())) as Draw
    assert.equal(s.players[s.drawer]!.id, 'r', 'whoever sat after them draws next — nobody skipped')
    s = ok(drawGame.act(s, r, 'pick', { index: 0 }, ctx())) as Draw
    s = ok(drawGame.act(s, null, 'timeup', { turn: s.turn }, ctx())) as Draw
    s = ok(drawGame.act(s, null, 'next', { turn: s.turn }, ctx())) as Draw
    assert.equal(s.players[s.drawer]!.id, 'm')
  })

  it('trivia: a question only waiting on them closes', () => {
    const options = trivia.options({ rounds: 5, seconds: 10 })
    if ('error' in options) throw new Error(options.error)
    let s = trivia.start([a, r], options, ctx()) as Quiz
    s = ok(trivia.act(s, null, 'open', { round: 0 }, ctx())) as Quiz
    s = ok(trivia.act(s, a, 'answer', { option: 0 }, ctx())) as Quiz
    assert.equal(s.phase, 'question')
    s = trivia.leave!(s, 'r', ctx())!
    assert.equal(s.phase, 'reveal')
  })

  it('mafia: an AI from the story takes the empty chair, card and all', () => {
    const options = mafia.options({ bots: 2, story: false, openingDiscussion: false })
    if ('error' in options) throw new Error(options.error)
    const people: Player[] = [a, r, m]
    let s = mafia.start(people, options, ctx()) as Mafia
    const role = s.players.find((p) => p.id === 'r')!.role
    s = mafia.leave!(s, 'r', ctx())!
    const chair = s.players.find((p) => p.id === 'r')!
    assert.notEqual(chair.bot, undefined, 'the seat is an AI now')
    assert.notEqual(chair.name, 'Rohan')
    assert.equal(chair.role, role, 'nobody’s card changed')
    assert.equal(new Set(s.players.filter((p) => p.bot !== undefined).map((p) => p.bot)).size, 3, 'a persona not already at the table')
    assert.ok(s.talk.some((t) => t.by === 'r' && t.text.includes('Rohan had to go')))
    assert.equal(mafia.leave!(s, 'r', ctx()), null, 'an AI never leaves')
    s = mafia.leave!(s, 'a', ctx())!
    assert.equal(mafia.leave!(s, 'm', ctx())!.phase, 'over', 'no people left at the table')
  })

  it('trap dash: a racer who left is driven by the computer', () => {
    let s = trapDash.start([a, r], {}, ctx())
    s = trapDash.leave!(s, 'r', ctx())!
    assert.equal(s.players.find((p) => p.id === 'r')!.bot, true)
    assert.notEqual(s.phase, 'over')
    assert.equal(trapDash.leave!(s, 'a', ctx())!.phase, 'over')
  })

  it('platformer: a racer who left drops off the course', () => {
    let s = platformer.start([a, r], {}, ctx())
    s = platformer.leave!(s, 'r', ctx())!
    assert.deepEqual(s.players.map((p) => p.id), ['a'])
    assert.equal(platformer.leave!(s, 'a', ctx())!.phase, 'over')
  })
})
