import { safeYT } from '@/features/watch/players/youtubeApi'

describe('safeYT', () => {
  it('returns what the call returns when the player is alive', () => {
    expect(safeYT(() => 42, 0)).toBe(42)
  })

  it('returns the fallback when the iframe API throws after teardown', () => {
    // The real error from a player whose iframe is gone.
    const gone = () => {
      throw new TypeError("Cannot read properties of null (reading 'src')")
    }
    expect(safeYT(gone, 0)).toBe(0)
    expect(safeYT(gone, false)).toBe(false)
  })
})
