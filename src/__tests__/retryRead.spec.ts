import { afterEach, describe, expect, it, vi } from 'vitest'
import { retryTransientRead } from '../api/retryRead'

describe('session verification read', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([401, 403, 404, 429])('does not retry a refusal or rate limit (%i)', async status => {
    const error = { response: { status } }
    const get = vi.fn().mockRejectedValue(error)
    await expect(retryTransientRead(get, () => true)).rejects.toBe(error)
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('does not re-issue the read after a new session has taken over', async () => {
    vi.useFakeTimers()
    let active = true
    const error = { code: 'ERR_NETWORK' }
    const get = vi.fn().mockRejectedValue(error)
    const result = expect(retryTransientRead(get, () => active)).rejects.toBe(error)
    await vi.advanceTimersByTimeAsync(100)
    active = false
    await vi.advanceTimersByTimeAsync(800)
    await result
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('does not replay a failed refresh or mutation', async () => {
    const error = { response: { status: 503 }, config: { method: 'post' } }
    const request = vi.fn().mockRejectedValue(error)
    await expect(retryTransientRead(request, () => true)).rejects.toBe(error)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('limits retries after repeated temporary failures', async () => {
    vi.useFakeTimers()
    const error = { response: { status: 503 } }
    const get = vi.fn().mockRejectedValue(error)
    const result = expect(retryTransientRead(get, () => true)).rejects.toBe(error)
    await vi.advanceTimersByTimeAsync(3000)
    await result
    expect(get).toHaveBeenCalledTimes(2)
  })
})
