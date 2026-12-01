/**
 * Wordle: colours follow Wordle's rules for repeated letters, nobody sees
 * anyone else's letters or the word before the reveal, and a round ends the
 * moment everyone is done.
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { Ctx } from '../src/games/engine.js'
import { mark, wordle, type Wordle } from '../src/games/wordle.js'
import { ANSWERS, GUESSES } from '../src/games/wordle.words.js'

const ctx = (): Ctx => ({ now: () => 1000, random: () => 0, schedule: () => undefined, clearSchedule: () => undefined })
const a = { id: 'a', name: 'Aditi' }
const r = { id: 'r', name: 'Rohan' }
const act = (s: Wordle, by: typeof a | null, action: string, payload = {}) => {
  const n = wordle.act(s, by, action, payload, ctx())
  if ('error' in n) throw new Error(n.error)
  return n as Wordle
}
const tryGuess = (s: Wordle, by: typeof a, word: string) => wordle.act(s, by, 'guess', { word }, ctx())
const start = (rounds = 3) => {
  const s = wordle.start([a, r], { rounds, roundSeconds: 180 }, ctx())
  s.word = 'crane'
  return s
}

describe('wordle', () => {
  it('marks repeated letters the way Wordle does', () => {
    assert.equal(mark('crane', 'crane'), '22222')
    assert.equal(mark('speed', 'abide'), '00101', 'one e in the word: only the first e lights up')
    assert.equal(mark('eerie', 'there'), '10102', 'the word has one e left after the green one, so only the first lights up')
    assert.equal(mark('llama', 'hello'), '11000', 'two l in the word, both shown as present')
  })

  it('has a fair word list: every answer is a real five-letter guess, and everyday words are accepted', () => {
    assert.ok(ANSWERS.length > 500)
    for (const word of ANSWERS) assert.match(word, /^[a-z]{5}$/)
    for (const word of ANSWERS) assert.ok(GUESSES.has(word))
    for (const word of ['hands', 'plays', 'liked', 'cries', 'adieu', 'crane']) assert.ok(GUESSES.has(word), word)
  })

  it('keeps the word and other people’s letters secret until the reveal', () => {
    let s = start()
    s = act(s, a, 'guess', { word: 'slate' })
    const forRohan = wordle.view(s, 'r') as { word: string | null; boards: Record<string, { guesses: string[] | null; marks: string[] }> }
    const forAditi = wordle.view(s, 'a') as typeof forRohan
    assert.equal(forRohan.word, null)
    assert.equal(forRohan.boards.a!.guesses, null, 'Rohan sees only colours')
    assert.deepEqual(forRohan.boards.a!.marks, ['00202'])
    assert.deepEqual(forAditi.boards.a!.guesses, ['slate'])
    assert.equal(JSON.stringify(forRohan).includes('crane'), false)
  })

  it('refuses words that aren’t words, repeats and moves out of turn', () => {
    let s = start()
    assert.deepEqual(tryGuess(s, a, 'xqzvw'), { error: 'Not in the word list' })
    assert.deepEqual(tryGuess(s, a, 'cat'), { error: 'Five letters, please' })
    s = act(s, a, 'guess', { word: 'slate' })
    assert.deepEqual(tryGuess(s, a, 'SLATE'), { error: 'You’ve tried that one' })
    assert.deepEqual(tryGuess(s, { id: 'x', name: 'Stranger' }, 'crane'), { error: 'Join the game to play' })
  })

  it('the first correct guess wins the round on the spot, for fewer tries more points', () => {
    let s = start()
    s = act(s, r, 'guess', { word: 'slate' })
    s = act(s, a, 'guess', { word: 'slate' })
    s = act(s, a, 'guess', { word: 'crane' })
    assert.equal(s.phase, 'reveal', 'nobody waits for Rohan')
    assert.equal(s.scores.a, 100 + 4 * 25)
    assert.equal(s.scores.r, 0)
    assert.deepEqual(s.history[0], { word: 'crane', winner: 'a', tries: 2, points: 200 })
    assert.deepEqual(tryGuess(s, r, 'crane'), { error: 'Wait for the next word' })
    const shown = wordle.view(s, 'r') as { word: string; boards: Record<string, { guesses: string[] }> }
    assert.equal(shown.word, 'crane')
    assert.deepEqual(shown.boards.a!.guesses, ['slate', 'crane'], 'everyone’s letters come out with the word')
  })

  it('a word nobody finds scores nobody', () => {
    let s = start()
    for (const word of ['slate', 'pious', 'dwarf', 'thumb', 'glyph', 'mixed']) s = act(s, a, 'guess', { word })
    for (const word of ['slate', 'pious', 'dwarf', 'thumb', 'glyph', 'mixed']) s = act(s, r, 'guess', { word })
    assert.equal(s.phase, 'reveal')
    assert.deepEqual(s.history[0], { word: 'crane', winner: null, tries: null, points: 0 })
  })

  it('runs out of tries after six, and the clock ends a round for everyone', () => {
    let s = start()
    for (const word of ['slate', 'pious', 'dwarf', 'thumb', 'glyph', 'mixed']) s = act(s, a, 'guess', { word })
    assert.deepEqual(tryGuess(s, a, 'crane'), { error: 'No tries left this round' })
    s = act(s, null, 'timeup', { round: 0 })
    assert.equal(s.phase, 'reveal')
    assert.equal(s.history[0]!.winner, null)
    s = act(s, null, 'next', { round: 0 })
    assert.equal(s.round, 1)
    assert.equal(s.phase, 'play')
    assert.notEqual(s.word, 'crane')
    assert.deepEqual(s.boards.a!.guesses, [], 'a fresh board each round')
  })

  it('a stale timer from an earlier round does nothing', () => {
    let s = start()
    s = act(s, null, 'timeup', { round: 0 })
    s = act(s, null, 'next', { round: 0 })
    assert.equal(act(s, null, 'timeup', { round: 0 }).phase, 'play')
  })

  it('ends after the last round with a ranked result, and lets people join mid-game', () => {
    let s = start(1)
    const joined = wordle.join!(s, { id: 'm', name: 'Meera' }, ctx())!
    assert.deepEqual(joined.boards.m!.guesses, [])
    s = act(s, a, 'guess', { word: 'crane' })
    s = act(s, null, 'timeup', { round: 0 })
    s = act(s, null, 'next', { round: 0 })
    assert.equal(s.phase, 'over')
    const result = wordle.over(s)!.summary as { winner: string; words: string[] }
    assert.equal(result.winner, 'Aditi')
    assert.deepEqual(result.words, ['crane'])
  })
})
