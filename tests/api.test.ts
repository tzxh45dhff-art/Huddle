/** Async test: how the app handles a good answer, a refusal and no server at all. */
import { api, ApiError } from '@/lib/api'

/** A pretend server reply. */
const reply = (status: number, body: unknown) => ({
  ok: status < 400,
  status,
  headers: { get: () => 'application/json' },
  json: async () => body,
})

afterEach(() => jest.restoreAllMocks())

describe('api', () => {
  it('returns the data when the request works', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue(reply(200, { rooms: [] }))

    await expect(api.get('/rooms')).resolves.toEqual({ rooms: [] })
    expect(globalThis.fetch).toHaveBeenCalledWith('/api/rooms', expect.anything())
  })

  it('throws the server’s message when it refuses', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue(reply(401, { error: 'Sign in first' }))

    await expect(api.get('/rooms')).rejects.toThrow('Sign in first')
  })

  it('explains itself when the server cannot be reached', async () => {
    globalThis.fetch = jest.fn().mockRejectedValue(new TypeError('network down'))

    await expect(api.get('/rooms')).rejects.toBeInstanceOf(ApiError)
  })

  it('sends a POST body as JSON', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue(reply(201, {}))

    await api.post('/rooms', { name: 'Movie night' })

    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/rooms',
      expect.objectContaining({ method: 'POST', body: '{"name":"Movie night"}' }),
    )
  })
})
