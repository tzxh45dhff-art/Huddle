import { act, renderHook } from '@testing-library/react'

import { useDriftCorrection, type Correctable, type DriftTuning } from '@/features/sync/useDriftCorrection'

/**
 * A stand-in for a player that obeys the room's clock the way a real one does:
 * it advances by its own rate, can be seeked, and starts out of step. `jitter`
 * makes its reported time wobble the way a real player's does.
 */
function fakePlayer(lag: number, options: { fine: boolean; jitter?: number }) {
  const state = { position: -lag, rate: 1, seeks: [] as number[], rateChanges: 0 }
  let flip = 1
  const handle: Correctable = {
    seek: (seconds) => {
      state.seeks.push(seconds)
      state.position = seconds
    },
    setRate: (rate) => {
      if (rate !== state.rate) state.rateChanges += 1
      state.rate = rate
    },
    getPosition: () => {
      flip = -flip
      return state.position + flip * (options.jitter ?? 0)
    },
    isBuffering: () => false,
    isPaused: () => false,
    isPlaying: () => true,
    supportsFineRate: options.fine,
  }
  return { state, handle }
}

/** The same figures the Listen tab uses. */
const MUSIC: DriftTuning = {
  hard: 0.6,
  hardCoarse: 1.0,
  soft: 0.1,
  nudge: 0.025,
  tickMs: 500,
  proportional: true,
  smooth: 3,
  earlyMs: 1500,
}

/** Run the room for `seconds`, moving the player on every 50ms like real time would. */
function run(player: ReturnType<typeof fakePlayer>, seconds: number) {
  for (let i = 0; i < seconds * 20; i++) {
    /* The player moves with the clock, so a reading taken on a tick sees no
       gap that was not really there. */
    player.state.position += player.state.rate * 0.05
    act(() => {
      jest.advanceTimersByTime(50)
    })
  }
}

describe('drift correction, tuned for music', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  function mount(player: ReturnType<typeof fakePlayer>) {
    const started = performance.now()
    renderHook(() =>
      useDriftCorrection({
        handle: player.handle,
        playing: true,
        seq: 0,
        targetPosition: () => (performance.now() - started) / 1000,
        enabled: true,
        tuning: MUSIC,
      }),
    )
  }

  it('closes a third of a second on a file by easing in, without seeking', () => {
    const player = fakePlayer(0.3, { fine: true })
    mount(player)
    run(player, 30)
    expect(Math.abs(30 - player.state.position)).toBeLessThan(0.1)
    expect(player.state.seeks).toEqual([])
    /* And it settled back to normal speed rather than staying fast. */
    expect(player.state.rate).toBe(1)
  })

  it('never strays more than 2.5% from normal speed — a change you cannot hear', () => {
    const player = fakePlayer(0.5, { fine: true })
    let widest = 0
    mount(player)
    for (let second = 0; second < 30; second++) {
      run(player, 1)
      widest = Math.max(widest, Math.abs(player.state.rate - 1))
    }
    expect(widest).toBeLessThanOrEqual(0.025 + 1e-9)
  })

  it('does not chase the wobble in a player’s own clock', () => {
    /* In step, but every reading is 80ms off one way or the other. Acting on
       each reading is what made the song sound cracked. */
    const player = fakePlayer(0, { fine: true, jitter: 0.08 })
    mount(player)
    run(player, 30)
    expect(player.state.rateChanges).toBe(0)
    expect(player.state.seeks).toEqual([])
  })

  it('never changes YouTube’s speed — small gaps are left alone', () => {
    const player = fakePlayer(0.5, { fine: false, jitter: 0.1 })
    mount(player)
    run(player, 20)
    expect(player.state.rateChanges).toBe(0)
    expect(player.state.seeks).toEqual([])
  })

  it('closes a real gap on YouTube with a single seek', () => {
    const player = fakePlayer(3, { fine: false })
    mount(player)
    run(player, 20)
    expect(player.state.seeks.length).toBe(1)
    expect(player.state.rateChanges).toBe(0)
  })
})
