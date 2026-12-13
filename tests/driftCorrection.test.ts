import { act, renderHook } from '@testing-library/react'

import { useDriftCorrection, type Correctable, type DriftTuning } from '@/features/sync/useDriftCorrection'

/**
 * A stand-in for a player that obeys the room's clock the way a real one does:
 * it advances by its own rate, can be seeked, and starts out of step.
 */
function fakePlayer(lag: number, options: { fine: boolean; pulse?: boolean }) {
  const state = { position: -lag, rate: 1, seeks: [] as number[] }
  const handle: Correctable = {
    seek: (seconds) => {
      state.seeks.push(seconds)
      state.position = seconds
    },
    setRate: (rate) => {
      state.rate = rate
    },
    getPosition: () => state.position,
    isBuffering: () => false,
    isPaused: () => false,
    isPlaying: () => true,
    supportsFineRate: options.fine,
    pulseRates: options.pulse ? () => ({ slow: 0.75, fast: 1.25 }) : undefined,
  }
  return { state, handle }
}

const MUSIC: DriftTuning = {
  hard: 0.5,
  hardCoarse: 1.6,
  soft: 0.04,
  nudge: 0.04,
  tickMs: 250,
  proportional: true,
  pulseSoft: 0.2,
  pulseStop: 0.06,
  earlyMs: 1500,
}

/** Run the room for `seconds`, moving the player on every 50ms like real time would. */
function run(player: ReturnType<typeof fakePlayer>, seconds: number) {
  for (let i = 0; i < seconds * 20; i++) {
    act(() => {
      jest.advanceTimersByTime(50)
    })
    player.state.position += player.state.rate * 0.05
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

  it('closes a third of a second on a file by speeding up, without seeking', () => {
    const player = fakePlayer(0.3, { fine: true })
    mount(player)
    run(player, 14)
    expect(Math.abs(14 - player.state.position)).toBeLessThan(0.05)
    expect(player.state.seeks).toEqual([])
    /* And it settled back to normal speed rather than staying fast. */
    expect(Math.abs(player.state.rate - 1)).toBeLessThan(0.01)
  })

  it('closes half a second on YouTube by pulsing its speed, without seeking', () => {
    const player = fakePlayer(0.5, { fine: false, pulse: true })
    mount(player)
    run(player, 14)
    expect(Math.abs(14 - player.state.position)).toBeLessThan(0.12)
    expect(player.state.seeks).toEqual([])
    expect(player.state.rate).toBe(1)
  })

  it('pulses slow when the player is ahead', () => {
    const player = fakePlayer(-0.5, { fine: false, pulse: true })
    mount(player)
    run(player, 14)
    expect(Math.abs(14 - player.state.position)).toBeLessThan(0.12)
    expect(player.state.seeks).toEqual([])
  })

  it('seeks a source that cannot be pulsed only when the gap is large', () => {
    const small = fakePlayer(0.5, { fine: false })
    mount(small)
    run(small, 12)
    expect(small.state.seeks).toEqual([])

    const large = fakePlayer(3, { fine: false })
    mount(large)
    run(large, 12)
    expect(large.state.seeks.length).toBe(1)
  })
})
