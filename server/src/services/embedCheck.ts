/**
 * Whether YouTube will let a video play inside somebody else's page.
 *
 * A song can be the right song and still be unplayable here: its uploader (or
 * its label) switched embedding off, or it is restricted where the viewer is.
 * Both surface in the player as the same dead end — "the uploader doesn't
 * allow this video to be embedded" — after the song has already been queued.
 *
 * Search with an API key can filter for embeddable videos up front; the
 * keyless search used by playlist imports cannot. The watch page states the
 * answer outright (`playableInEmbed`), so this reads just enough of it to find
 * that flag and stops — the page is large and only the first part matters.
 *
 * Unknown is treated as playable: a slow or blocked check must never be the
 * reason a song goes missing from an import.
 */

const cache = new Map<string, boolean>()
const MAX_BYTES = 900_000
const FLAG = /"playableInEmbed":(true|false)/

export async function playableInEmbed(id: string): Promise<boolean> {
  const known = cache.get(id)
  if (known !== undefined) return known

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(id)}`, {
      signal: controller.signal,
      headers: {
        'user-agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
        'accept-language': 'en',
        cookie: 'CONSENT=YES+1; SOCS=CAI',
      },
    })
    if (!response.ok || !response.body) return true

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let text = ''
    let read = 0
    while (read < MAX_BYTES) {
      const { done, value } = await reader.read()
      if (done) break
      read += value.length
      text += decoder.decode(value, { stream: true })
      const found = FLAG.exec(text)
      if (found) {
        void reader.cancel()
        const answer = found[1] === 'true'
        cache.set(id, answer)
        return answer
      }
      /* Only the tail can hold a flag split across two chunks. */
      text = text.slice(-64)
    }
    void reader.cancel()
    return true
  } catch {
    return true
  } finally {
    clearTimeout(timer)
  }
}
