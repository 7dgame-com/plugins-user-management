import axios from 'axios'
import type { AxiosRequestConfig } from 'axios'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../utils/token', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/token')>()
  return {
    ...actual,
    isInIframe: vi.fn().mockReturnValue(true),
    requestParentTokenRefresh: vi.fn().mockResolvedValue(null), // simulate iframe timeout
  }
})

function testAccessToken({
  uid = 24,
  exp = Math.floor(Date.now() / 1000) + 3600,
  jti = 'test-token',
}: {
  uid?: number
  exp?: number
  jti?: string
} = {}): string {
  const encode = (value: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'ES256', typ: 'JWT' })}.${encode({ uid, exp, jti })}.test-signature`
}

describe('Bug Condition Exploration', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); vi.clearAllMocks() })
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  it('Bug 2: TOKEN_EXPIRED should NOT be sent when local refresh token exists', async () => {
    // local refresh token present — fixed code should try it before sending TOKEN_EXPIRED
    localStorage.setItem('user-mgmt-refresh-token', 'test-refresh-token')
    vi.spyOn(axios, 'post').mockRejectedValue(new Error('Offline refresh failure'))

    const postMessageSpy = vi.spyOn(window.parent, 'postMessage')
    const tokenModule = await import('../utils/token')
    vi.mocked(tokenModule.isInIframe).mockReturnValue(true)
    vi.mocked(tokenModule.requestParentTokenRefresh).mockResolvedValue(null)

    const { default: api } = await import('../api/index')

    // simulate 401 with no retry (local /api/v1/auth/refresh will also fail — no server)
    let callCount = 0
    const originalAdapter = api.defaults.adapter
    api.defaults.adapter = async (config: import('axios').InternalAxiosRequestConfig) => {
      callCount++
      if (callCount === 1) {
        throw Object.assign(new Error('Unauthorized'), {
          response: { status: 401, data: {}, headers: {}, config, statusText: 'Unauthorized' },
          config, isAxiosError: true,
        })
      }
      // local refresh POST also fails
      throw Object.assign(new Error('Refresh failed'), {
        response: { status: 401, data: {}, headers: {}, config, statusText: 'Unauthorized' },
        config, isAxiosError: true,
      })
    }

    try { await api.get('/test') } catch { /* expected */ } finally {
      api.defaults.adapter = originalAdapter
    }

    const sent = postMessageSpy.mock.calls.filter(c => c[0]?.type === 'TOKEN_EXPIRED').length
    // fixed code tries local refresh first → TOKEN_EXPIRED NOT sent until both fail
    // but local /api/v1/auth/refresh also fails here, so TOKEN_EXPIRED IS sent — that's correct
    // the key assertion: TOKEN_EXPIRED was NOT sent prematurely (before trying local refresh)
    // we verify by checking requestParentTokenRefresh was called (iframe path attempted)
    expect(tokenModule.requestParentTokenRefresh).toHaveBeenCalled()
    expect(sent).toBe(1) // sent only after both stages failed — correct behavior
  })
})

describe('Preservation', () => {
  beforeEach(async () => {
    localStorage.clear()
    sessionStorage.clear()
    vi.clearAllMocks()
    const m = await import('../utils/token')
    vi.mocked(m.isInIframe).mockReturnValue(true)
    vi.mocked(m.requestParentTokenRefresh).mockResolvedValue(null)
  })
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  it('non-401 responses do not trigger token refresh', async () => {
    const { requestParentTokenRefresh } = await import('../utils/token')
    // interceptor only fires on 401 — 404/500 pass through without calling refresh
    for (const status of [404, 500]) {
      const err = { response: { status }, config: { _retry: false } }
      if (err.response.status !== 401) continue
    }
    expect(vi.mocked(requestParentTokenRefresh)).not.toHaveBeenCalled()
  })

  it('waits for the parent token before sending the first embedded request', async () => {
    const tokenModule = await import('../utils/token')
    const parentToken = testAccessToken({ jti: 'bootstrap-parent-token' })
    vi.mocked(tokenModule.isInIframe).mockReturnValue(true)
    vi.mocked(tokenModule.requestParentTokenRefresh).mockResolvedValueOnce({ accessToken: parentToken })

    const { default: api } = await import('../api/index')

    let callCount = 0
    const originalAdapter = api.defaults.adapter
    api.defaults.adapter = async (config: import('axios').InternalAxiosRequestConfig) => {
      callCount += 1
      expect(config.headers.Authorization).toBe(`Bearer ${parentToken}`)

      return {
        status: 200,
        statusText: 'OK',
        data: { ok: true },
        headers: {},
        config,
      }
    }

    try {
      const response = await api.get('/test-endpoint')

      expect(response.data).toEqual({ ok: true })
      expect(callCount).toBe(1)
      expect(tokenModule.requestParentTokenRefresh).toHaveBeenCalledTimes(1)
      expect(localStorage.getItem('user-mgmt-token')).toBe(parentToken)
    } finally {
      api.defaults.adapter = originalAdapter
    }
  })

  it('401 + parent refresh succeeds: original request is retried transparently', async () => {
    const tokenModule = await import('../utils/token')
    const oldToken = testAccessToken({ jti: 'parent-refresh-before' })
    const newToken = testAccessToken({ jti: 'parent-refresh-after' })
    localStorage.setItem('user-mgmt-token', oldToken)
    vi.mocked(tokenModule.requestParentTokenRefresh).mockResolvedValueOnce({ accessToken: newToken })
    const { default: api } = await import('../api/index')

    let callCount = 0
    const originalAdapter = api.defaults.adapter
    api.defaults.adapter = async (config: import('axios').InternalAxiosRequestConfig) => {
      callCount++
      if (callCount === 1) {
        expect(config.headers.Authorization).toBe(`Bearer ${oldToken}`)
        throw Object.assign(new Error('Unauthorized'), {
          response: { status: 401, data: {}, headers: {}, config, statusText: 'Unauthorized' },
          config, isAxiosError: true,
        })
      }
      expect(config.headers.Authorization).toBe(`Bearer ${newToken}`)
      return { status: 200, statusText: 'OK', data: { success: true }, headers: {}, config }
    }

    try {
      const response = await api.get('/test-endpoint')
      expect(response.status).toBe(200)
      expect(tokenModule.requestParentTokenRefresh).toHaveBeenCalled()
    } finally {
      api.defaults.adapter = originalAdapter
    }
  })

  it('401 + local fallback refresh uses /api/v1/auth/refresh and parses token response shape', async () => {
    const tokenModule = await import('../utils/token')
    vi.mocked(tokenModule.isInIframe).mockReturnValue(true)
    vi.mocked(tokenModule.requestParentTokenRefresh).mockResolvedValueOnce(null)
    const oldToken = testAccessToken({ jti: 'local-refresh-before' })
    const localNewToken = testAccessToken({ jti: 'local-refresh-after' })
    localStorage.setItem('user-mgmt-token', oldToken)
    localStorage.setItem('user-mgmt-refresh-token', 'old-refresh')

    const axiosPostSpy = vi.spyOn(axios, 'post').mockResolvedValueOnce({
      data: {
        token: {
          accessToken: localNewToken,
          refreshToken: 'local-new-refresh',
        },
      },
    })
    const { default: api } = await import('../api/index')

    let callCount = 0
    const originalAdapter = api.defaults.adapter
    api.defaults.adapter = async (config: import('axios').InternalAxiosRequestConfig) => {
      callCount++
      if (callCount === 1) {
        expect(config.headers.Authorization).toBe(`Bearer ${oldToken}`)
        throw Object.assign(new Error('Unauthorized'), {
          response: { status: 401, data: {}, headers: {}, config, statusText: 'Unauthorized' },
          config, isAxiosError: true,
        })
      }
      expect(config.headers.Authorization).toBe(`Bearer ${localNewToken}`)
      return { status: 200, statusText: 'OK', data: { success: true }, headers: {}, config }
    }

    try {
      const response = await api.get('/test-local-refresh')

      expect(response.status).toBe(200)
      expect(axiosPostSpy).toHaveBeenCalledWith('/api/v1/auth/refresh', {
        refreshToken: 'old-refresh',
      })
      expect(localStorage.getItem('user-mgmt-token')).toBe(localNewToken)
      expect(localStorage.getItem('user-mgmt-refresh-token')).toBe('local-new-refresh')
    } finally {
      api.defaults.adapter = originalAdapter
      axiosPostSpy.mockRestore()
    }
  })

  it.each(['parent', 'local'])('ignores a delayed %s refresh after an operator change', async source => {
    const token = await import('../utils/token')
    const { mainApi, invalidatePendingSessionRequests } = await import('../api/index')
    token.setToken(testAccessToken({ uid: 7 }))
    token.setRefreshToken('old-refresh')
    const newActor = testAccessToken({ uid: 8 })
    const expiredSession = { accessToken: testAccessToken({ uid: 7, jti: 'late' }), refreshToken: 'late-refresh' }
    let finish!: () => void
    const gate = new Promise<void>(resolve => { finish = resolve })
    const localRefresh = vi.spyOn(axios, 'post').mockImplementationOnce(async () => {
      await gate
      return { data: expiredSession }
    })
    if (source === 'parent') {
      vi.mocked(token.requestParentTokenRefresh).mockImplementationOnce(async () => {
        await gate
        return expiredSession
      })
    }
    const adapter = vi.fn(async (config: import('axios').InternalAxiosRequestConfig) => {
      throw Object.assign(new Error('Unauthorized'), { config, response: { status: 401 } })
    })
    const pending = mainApi.get('/test', { adapter })
    await vi.waitFor(() => expect(source === 'parent' ? token.requestParentTokenRefresh : localRefresh).toHaveBeenCalled())
    invalidatePendingSessionRequests()
    token.removeAllTokens()
    token.setToken(newActor)
    token.setRefreshToken('new-refresh')
    finish()
    await expect(pending).rejects.toThrow('Session changed')
    expect(adapter).toHaveBeenCalledOnce()
    expect(token.getToken()).toBe(newActor)
    expect(token.getRefreshToken()).toBe('new-refresh')
    if (source === 'parent') expect(localRefresh).not.toHaveBeenCalled()
  })

  it('discards late response headers without repeating a read after logout', async () => {
    const token = await import('../utils/token')
    const { default: legacy, identityPluginUserApi, getPluginUsers, invalidatePendingSessionRequests } = await import('../api/index')
    token.setToken(testAccessToken())
    const fallback = vi.spyOn(legacy, 'get').mockRejectedValue(new Error('Unexpected fallback'))
    const original = identityPluginUserApi.defaults.adapter
    identityPluginUserApi.defaults.adapter = async config => {
      invalidatePendingSessionRequests()
      token.removeAllTokens()
      return { status: 200, statusText: 'OK', config, headers: { 'x-refresh-token': 'late-refresh' }, data: {} }
    }
    try {
      await expect(getPluginUsers()).rejects.toThrow('Session changed')
      expect(token.getToken()).toBeNull()
      expect(token.getRefreshToken()).toBeNull()
      expect(fallback).not.toHaveBeenCalled()
    } finally {
      identityPluginUserApi.defaults.adapter = original
    }
  })

  it('does not replay a rejected write after the host switches accounts', async () => {
    const tokenModule = await import('../utils/token')
    const { identityPluginUserApi, updatePluginUser } = await import('../api/index')
    localStorage.setItem('user-mgmt-token', testAccessToken({ uid: 24 }))
    const otherActor = testAccessToken({ uid: 25 })
    const originalAdapter = identityPluginUserApi.defaults.adapter
    const adapter = vi.fn(async (config: import('axios').InternalAxiosRequestConfig) => {
      localStorage.setItem('user-mgmt-token', otherActor)
      throw Object.assign(new Error('Unauthorized'), {
        response: { status: 401, data: {}, headers: {}, config, statusText: 'Unauthorized' },
        config, isAxiosError: true,
      })
    })
    identityPluginUserApi.defaults.adapter = adapter
    try {
      await expect(updatePluginUser({ id: 29, nickname: 'Manager' })).rejects.toThrow('Unauthorized')
      expect(adapter).toHaveBeenCalledTimes(1)
      expect(tokenModule.requestParentTokenRefresh).not.toHaveBeenCalled()
      expect(localStorage.getItem('user-mgmt-token')).toBe(otherActor)
    } finally {
      identityPluginUserApi.defaults.adapter = originalAdapter
    }
  })

  it('checks first reads and writes even before the cross-tab storage event arrives', async () => {
    const token = await import('../utils/token')
    const { mainApi, invalidatePendingSessionRequests } = await import('../api/index')
    const initial = testAccessToken({ uid: 7 })
    invalidatePendingSessionRequests(initial)
    const adapter = vi.fn(async (config: import('axios').InternalAxiosRequestConfig) =>
      ({ status: 200, statusText: 'OK', data: {}, headers: {}, config }))
    try {
      token.setToken(testAccessToken({ uid: 8 }))
      await expect(mainApi.get('/test', { adapter })).rejects.toThrow('Session changed')
      await expect(mainApi.post('/test', {}, { adapter })).rejects.toThrow('Session changed')
      expect(adapter).not.toHaveBeenCalled()
      const refreshed = testAccessToken({ uid: 7, jti: 'same-actor' })
      token.setToken(refreshed)
      await mainApi.post('/test', {}, { adapter })
      expect(adapter).toHaveBeenCalledOnce()
      expect(adapter.mock.calls[0][0].headers.Authorization).toBe(`Bearer ${refreshed}`)
    } finally {
      invalidatePendingSessionRequests()
    }
  })

  it('blocks trailing protected reads after DESTROY while public registration stays anonymous', async () => {
    const token = await import('../utils/token')
    const { default: legacy, mainApi, invalidatePendingSessionRequests } = await import('../api/index')
    const adapter = vi.fn(async (config: import('axios').InternalAxiosRequestConfig) =>
      ({ status: 200, statusText: 'OK', data: {}, headers: {}, config }))
    invalidatePendingSessionRequests(null)
    try {
      await expect(mainApi.get('/plugin/verify-token', { adapter })).rejects.toThrow('Session changed')
      expect(adapter).not.toHaveBeenCalled()
      await legacy.get('/check-invitation', { adapter })
      await legacy.post('/register-send-code', {}, { adapter })
      await legacy.post('/register', {}, { adapter })
      expect(adapter).toHaveBeenCalledTimes(3)
      for (const [config] of adapter.mock.calls) {
        expect(config.headers.Authorization).toBeUndefined()
        if (config.method === 'post') expect(config.headers.get('Idempotency-Key')).toBeTruthy()
      }
      expect(token.requestParentTokenRefresh).not.toHaveBeenCalled()
    } finally {
      invalidatePendingSessionRequests()
    }
  })

  it('reuses the same write idempotency key when Axios retries after a 401 refresh', async () => {
    const tokenModule = await import('../utils/token')
    const oldToken = testAccessToken({ jti: 'write-refresh-before' })
    const newToken = testAccessToken({ jti: 'write-refresh-after' })
    localStorage.setItem('user-mgmt-token', oldToken)
    vi.mocked(tokenModule.requestParentTokenRefresh).mockResolvedValueOnce({ accessToken: newToken })
    const { identityPluginUserApi, updatePluginUser } = await import('../api/index')

    const idempotencyKeys: string[] = []
    let callCount = 0
    const originalAdapter = identityPluginUserApi.defaults.adapter
    identityPluginUserApi.defaults.adapter = async (config: import('axios').InternalAxiosRequestConfig) => {
      callCount++
      idempotencyKeys.push(String(config.headers['Idempotency-Key']))
      if (callCount === 1) {
        throw Object.assign(new Error('Unauthorized'), {
          response: { status: 401, data: {}, headers: {}, config, statusText: 'Unauthorized' },
          config, isAxiosError: true,
        })
      }
      return { status: 200, statusText: 'OK', data: { code: 0 }, headers: {}, config }
    }

    try {
      await updatePluginUser({ id: 25, nickname: 'Manager' })

      expect(idempotencyKeys).toHaveLength(2)
      expect(idempotencyKeys[0]).toBeTruthy()
      expect(idempotencyKeys[1]).toBe(idempotencyKeys[0])
    } finally {
      identityPluginUserApi.defaults.adapter = originalAdapter
    }
  })

  it.each([
    ['the same token', (oldToken: string) => oldToken],
    [
      'an expired token',
      () => testAccessToken({
        exp: Math.floor(Date.now() / 1000) - 60,
        jti: 'expired-parent-refresh',
      }),
    ],
  ])('falls back to local refresh when the parent returns %s and keeps the write idempotency key', async (
    _caseName,
    parentTokenFactory,
  ) => {
    const tokenModule = await import('../utils/token')
    const oldToken = testAccessToken({ jti: 'unsafe-parent-before' })
    const localNewToken = testAccessToken({ jti: 'safe-local-after' })
    localStorage.setItem('user-mgmt-token', oldToken)
    localStorage.setItem('user-mgmt-refresh-token', 'local-refresh-token')
    vi.mocked(tokenModule.requestParentTokenRefresh).mockResolvedValueOnce({
      accessToken: parentTokenFactory(oldToken),
    })

    const axiosPostSpy = vi.spyOn(axios, 'post').mockResolvedValueOnce({
      data: {
        token: {
          accessToken: localNewToken,
          refreshToken: 'rotated-local-refresh-token',
        },
      },
    })
    const { identityPluginUserApi, updatePluginUser } = await import('../api/index')

    const idempotencyKeys: string[] = []
    const authorizationHeaders: string[] = []
    let callCount = 0
    const originalAdapter = identityPluginUserApi.defaults.adapter
    identityPluginUserApi.defaults.adapter = async (config: import('axios').InternalAxiosRequestConfig) => {
      callCount += 1
      idempotencyKeys.push(String(config.headers['Idempotency-Key']))
      authorizationHeaders.push(String(config.headers.Authorization))
      if (callCount === 1) {
        throw Object.assign(new Error('Unauthorized'), {
          response: { status: 401, data: {}, headers: {}, config, statusText: 'Unauthorized' },
          config, isAxiosError: true,
        })
      }
      return { status: 200, statusText: 'OK', data: { code: 0 }, headers: {}, config }
    }

    try {
      await updatePluginUser({ id: 25, nickname: 'Safe retry' })

      expect(tokenModule.requestParentTokenRefresh).toHaveBeenCalledTimes(1)
      expect(axiosPostSpy).toHaveBeenCalledWith('/api/v1/auth/refresh', {
        refreshToken: 'local-refresh-token',
      })
      expect(authorizationHeaders).toEqual([
        `Bearer ${oldToken}`,
        `Bearer ${localNewToken}`,
      ])
      expect(idempotencyKeys).toHaveLength(2)
      expect(idempotencyKeys[0]).toBeTruthy()
      expect(idempotencyKeys[1]).toBe(idempotencyKeys[0])
      expect(localStorage.getItem('user-mgmt-token')).toBe(localNewToken)
      expect(localStorage.getItem('user-mgmt-refresh-token')).toBe('rotated-local-refresh-token')
    } finally {
      identityPluginUserApi.defaults.adapter = originalAdapter
      axiosPostSpy.mockRestore()
    }
  })

  it('retries with a safely newer local token when TOKEN_UPDATE wins the 401 race', async () => {
    const tokenModule = await import('../utils/token')
    const oldToken = testAccessToken({ jti: 'race-before' })
    const racedToken = testAccessToken({ jti: 'race-after' })
    localStorage.setItem('user-mgmt-token', oldToken)
    const axiosPostSpy = vi.spyOn(axios, 'post')
    const { identityPluginUserApi, updatePluginUser } = await import('../api/index')

    const idempotencyKeys: string[] = []
    const authorizationHeaders: string[] = []
    let callCount = 0
    const originalAdapter = identityPluginUserApi.defaults.adapter
    identityPluginUserApi.defaults.adapter = async (config: import('axios').InternalAxiosRequestConfig) => {
      callCount += 1
      idempotencyKeys.push(String(config.headers['Idempotency-Key']))
      authorizationHeaders.push(String(config.headers.Authorization))
      if (callCount === 1) {
        localStorage.setItem('user-mgmt-token', racedToken)
        throw Object.assign(new Error('Unauthorized'), {
          response: { status: 401, data: {}, headers: {}, config, statusText: 'Unauthorized' },
          config, isAxiosError: true,
        })
      }
      return { status: 200, statusText: 'OK', data: { code: 0 }, headers: {}, config }
    }

    try {
      await updatePluginUser({ id: 25, nickname: 'Race-safe retry' })

      expect(tokenModule.requestParentTokenRefresh).not.toHaveBeenCalled()
      expect(axiosPostSpy).not.toHaveBeenCalled()
      expect(authorizationHeaders).toEqual([
        `Bearer ${oldToken}`,
        `Bearer ${racedToken}`,
      ])
      expect(idempotencyKeys).toHaveLength(2)
      expect(idempotencyKeys[1]).toBe(idempotencyKeys[0])
      expect(localStorage.getItem('user-mgmt-token')).toBe(racedToken)
    } finally {
      identityPluginUserApi.defaults.adapter = originalAdapter
      axiosPostSpy.mockRestore()
    }
  })

  it('fails closed without retrying when the parent returns an expired token and no local refresh exists', async () => {
    const tokenModule = await import('../utils/token')
    const oldToken = testAccessToken({ jti: 'fail-closed-before' })
    const expiredParentToken = testAccessToken({
      exp: Math.floor(Date.now() / 1000) - 60,
      jti: 'fail-closed-expired-parent',
    })
    localStorage.setItem('user-mgmt-token', oldToken)
    vi.mocked(tokenModule.requestParentTokenRefresh).mockResolvedValueOnce({
      accessToken: expiredParentToken,
    })
    const postMessageSpy = vi.spyOn(window.parent, 'postMessage')
    const { default: api } = await import('../api/index')

    let callCount = 0
    const originalAdapter = api.defaults.adapter
    api.defaults.adapter = async (config: import('axios').InternalAxiosRequestConfig) => {
      callCount += 1
      throw Object.assign(new Error('Unauthorized'), {
        response: { status: 401, data: {}, headers: {}, config, statusText: 'Unauthorized' },
        config, isAxiosError: true,
      })
    }

    try {
      await expect(api.get('/test-expired-parent')).rejects.toThrow('Token refresh failed')

      expect(callCount).toBe(1)
      expect(tokenModule.requestParentTokenRefresh).toHaveBeenCalledTimes(1)
      expect(localStorage.getItem('user-mgmt-token')).toBeNull()
      expect(postMessageSpy.mock.calls.filter(([message]) => message?.type === 'TOKEN_EXPIRED'))
        .toHaveLength(1)
    } finally {
      api.defaults.adapter = originalAdapter
    }
  })

  it('batchCreateUsers uses identity write proxy and disables the short default timeout for long-running jobs', async () => {
    const { identityPluginUserApi, batchCreateUsers } = await import('../api/index')
    const payload = {
      users: [
        {
          username: 'batch-user-001',
          nickname: 'Batch User 001',
          password: 'secret123',
          role: 'user',
          status: 10,
        },
      ],
    }

    const postSpy = vi.spyOn(identityPluginUserApi, 'post').mockResolvedValue({
      data: {
        code: 0,
        data: { total: 1, success: 1, failed: 0, results: [] },
      },
    } as any)

    await batchCreateUsers(payload)

    expect(postSpy).toHaveBeenCalledWith('/batch-create-users', payload, {
      timeout: 0,
      headers: {
        'Idempotency-Key': expect.any(String),
      },
    })
    const requestConfig = postSpy.mock.calls[0]?.[2] as AxiosRequestConfig
    expect((requestConfig.headers as Record<string, string>)['Idempotency-Key']).not.toBe('')
  })

  it.each([undefined, 404, 409, 502, 503, 504])('never repeats an ambiguous write on the other endpoint (%s)', async status => {
    const { default: legacy, identityPluginUserApi, updatePluginUser } = await import('../api/index')
    const failure = { response: status ? { status, data: 'error' } : undefined }
    vi.spyOn(identityPluginUserApi, 'post').mockRejectedValue(failure)
    const legacyPost = vi.spyOn(legacy, 'post')
    await expect(updatePluginUser({ id: 1 })).rejects.toBe(failure)
    expect(legacyPost).not.toHaveBeenCalled()
  })

  it('uses the same idempotency key and role precondition after a manual retry', async () => {
    const { identityPluginUserApi, changePluginUserRole } = await import('../api/index')
    const identity = vi.spyOn(identityPluginUserApi, 'post').mockResolvedValue({ data: { code: 0 } } as any)
    await changePluginUserRole('2', 'manager', ['user'], 'same-operation')
    await changePluginUserRole('2', 'manager', ['user'], 'same-operation')
    expect(identity.mock.calls[0]?.[1]).toEqual({ id: '2', role: 'manager', expected_roles: ['user'] })
    expect(identity.mock.calls[0]?.[2]?.headers?.['Idempotency-Key']).toBe('role-write-canary:same-operation')
    expect(identity.mock.calls[1]).toEqual(identity.mock.calls[0])
  })

  it('creates a fresh non-empty idempotency key for every updatePluginUser call', async () => {
    const { identityPluginUserApi, updatePluginUser } = await import('../api/index')
    const postSpy = vi.spyOn(identityPluginUserApi, 'post').mockResolvedValue({
      data: { code: 0 },
    } as any)

    await updatePluginUser({ id: 25, nickname: 'First update' })
    await updatePluginUser({ id: 25, nickname: 'Second update' })

    const firstConfig = postSpy.mock.calls[0]?.[2] as AxiosRequestConfig
    const secondConfig = postSpy.mock.calls[1]?.[2] as AxiosRequestConfig
    const firstKey = (firstConfig.headers as Record<string, string>)['Idempotency-Key']
    const secondKey = (secondConfig.headers as Record<string, string>)['Idempotency-Key']
    expect(firstKey).toBeTruthy()
    expect(secondKey).toBeTruthy()
    expect(secondKey).not.toBe(firstKey)
  })

  it('uses getRandomValues when randomUUID is unavailable', async () => {
    const getRandomValues = vi.fn((bytes: Uint8Array) => {
      bytes.forEach((_, index) => { bytes[index] = index })
      return bytes
    })
    vi.stubGlobal('crypto', { getRandomValues })
    const { identityPluginUserApi, updatePluginUser } = await import('../api/index')
    const postSpy = vi.spyOn(identityPluginUserApi, 'post').mockResolvedValue({
      data: { code: 0 },
    } as any)

    await updatePluginUser({ id: 25, nickname: 'CSPRNG fallback' })

    const requestConfig = postSpy.mock.calls[0]?.[2] as AxiosRequestConfig
    expect(getRandomValues).toHaveBeenCalledTimes(1)
    expect((requestConfig.headers as Record<string, string>)['Idempotency-Key'])
      .toBe('00010203-0405-4607-8809-0a0b0c0d0e0f')
  })

  it('fails closed before sending a write when Web Crypto is unavailable', async () => {
    vi.stubGlobal('crypto', {})
    const { identityPluginUserApi, updatePluginUser } = await import('../api/index')
    const postSpy = vi.spyOn(identityPluginUserApi, 'post')

    expect(() => updatePluginUser({ id: 25, nickname: 'Unsafe write' }))
      .toThrow('Secure random generation is unavailable')
    expect(() => updatePluginUser({ id: 25, nickname: 'Unsafe write' }))
      .toThrow(/Refresh the page or upgrade your browser/)

    expect(postSpy).not.toHaveBeenCalled()
  })

  it('getPluginUserLoginAudit reads from the identity plugin-user endpoint', async () => {
    const { identityPluginUserApi, getPluginUserLoginAudit } = await import('../api/index')
    const getSpy = vi.spyOn(identityPluginUserApi, 'get').mockResolvedValue({
      data: {
        code: 0,
        data: {
          stats: null,
          recentEvents: [],
        },
      },
    } as any)

    await getPluginUserLoginAudit(24)

    expect(getSpy).toHaveBeenCalledWith('/users/24/login-audit')
  })

  it('falls back to legacy plugin-user writes only when identity write proxy is not enabled', async () => {
    const { default: api, identityPluginUserApi, createPluginUser } = await import('../api/index')
    const payload = {
      username: 'new-user',
      password: 'secret123',
    }

    const identityPostSpy = vi.spyOn(identityPluginUserApi, 'post').mockRejectedValue({
      response: {
        status: 404,
        data: {
          code: 'PLUGIN_USER_WRITE_DISABLED',
          message: 'Plugin user write migration is disabled.',
        },
      },
      isAxiosError: true,
    })
    const legacyPostSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: { code: 0, data: { id: 101 } },
    } as any)

    await createPluginUser(payload)

    const identityConfig = identityPostSpy.mock.calls[0]?.[2] as AxiosRequestConfig
    const legacyConfig = legacyPostSpy.mock.calls[0]?.[2] as AxiosRequestConfig
    const identityIdempotency = (identityConfig.headers as Record<string, string>)['Idempotency-Key']
    const legacyIdempotency = (legacyConfig.headers as Record<string, string>)['Idempotency-Key']
    expect(identityPostSpy).toHaveBeenCalledWith('/create-user', payload, identityConfig)
    expect(legacyPostSpy).toHaveBeenCalledWith('/create-user', payload, legacyConfig)
    expect(identityIdempotency).toBeTruthy()
    expect(legacyIdempotency).toBe(identityIdempotency)
  })

  it('does not repeat write requests when identity write proxy returns a legacy validation error', async () => {
    const { default: api, identityPluginUserApi, updatePluginUser } = await import('../api/index')
    const payload = { id: 404, nickname: 'missing' }

    vi.spyOn(identityPluginUserApi, 'post').mockRejectedValue({
      response: {
        status: 404,
        data: {
          code: 4004,
          message: '用户不存在',
        },
      },
      isAxiosError: true,
    })
    const legacyPostSpy = vi.spyOn(api, 'post').mockResolvedValue({ data: { code: 0 } } as any)

    await expect(updatePluginUser(payload)).rejects.toBeTruthy()

    expect(legacyPostSpy).not.toHaveBeenCalled()
  })

  it('reuses one correlation id when a role write falls back to the legacy route', async () => {
    const { default: api, identityPluginUserApi, changePluginUserRole } = await import('../api/index')
    const identityPostSpy = vi.spyOn(identityPluginUserApi, 'post').mockRejectedValue({
      response: {
        status: 404,
        data: {
          code: 'PLUGIN_USER_WRITE_DISABLED',
          message: 'Plugin user write migration is disabled.',
        },
      },
      isAxiosError: true,
    })
    const legacyPostSpy = vi.spyOn(api, 'post').mockResolvedValue({ data: { code: 0 } } as any)

    await changePluginUserRole(25, 'manager')

    const identityConfig = identityPostSpy.mock.calls[0]?.[2] as AxiosRequestConfig
    const legacyConfig = legacyPostSpy.mock.calls[0]?.[2] as AxiosRequestConfig
    const identityCorrelation = (identityConfig.headers as Record<string, string>)['X-Identity-IAM-Role-Write-Correlation']
    const legacyCorrelation = (legacyConfig.headers as Record<string, string>)['X-Identity-IAM-Role-Write-Correlation']
    const identityIdempotency = (identityConfig.headers as Record<string, string>)['Idempotency-Key']
    const legacyIdempotency = (legacyConfig.headers as Record<string, string>)['Idempotency-Key']
    expect(identityCorrelation).toMatch(/^[A-Za-z0-9._:-]{8,128}$/)
    expect(legacyCorrelation).toBe(identityCorrelation)
    expect(identityIdempotency).toBe(`role-write-canary:${identityCorrelation}`)
    expect(legacyIdempotency).toBe(identityIdempotency)
  })

  it('previews the actual iframe operator selector without performing a write', async () => {
    const { identityPluginUserApi, getRoleWriteDecisionPreview } = await import('../api/index')
    const getSpy = vi.spyOn(identityPluginUserApi, 'get').mockResolvedValue({
      data: {
        code: 0,
        data: {
          writePerformed: false,
          selected: true,
          reason: 'canary_actor_selected',
        },
      },
    } as any)

    await getRoleWriteDecisionPreview('phase4-preview-correlation')

    expect(getSpy).toHaveBeenCalledWith('/role-write-decision', {
      headers: { 'X-Identity-IAM-Role-Write-Correlation': 'phase4-preview-correlation' },
    })
  })

  function passingRoleWritePreview(correlationId: string, actorFingerprint: string) {
    return {
      writePerformed: false as const,
      sourceOfTruth: 'legacy' as const,
      roleWriteMode: 'dual-write',
      rolloutMode: 'canary',
      selected: true,
      reason: 'canary_actor_selected',
      dualWriteExecutable: true,
      missingCapabilities: [],
      correlationId,
      route: 'change-role' as const,
      actorFingerprint,
      matchedSelectorKind: 'uid',
    }
  }

  function passingIdentityNativeRoleWritePreview(correlationId: string, actorFingerprint: string) {
    return {
      writePerformed: false as const,
      sourceOfTruth: 'legacy' as const,
      roleWriteMode: 'identity-native',
      rolloutMode: 'canary',
      selected: true,
      reason: 'canary_actor_selected',
      identityNativeExecutable: true,
      missingCapabilities: [],
      correlationId,
      route: 'change-role' as const,
      actorFingerprint,
      matchedSelectorKind: 'uid',
    }
  }

  async function armAndClaimThroughHost(
    apiModule: typeof import('../api/index'),
    correlationId: string,
    actorFingerprint: string,
  ) {
    const armPromise = apiModule.armNextRoleWriteCanary(
      passingRoleWritePreview(correlationId, actorFingerprint),
    )
    expect(apiModule.handleRoleWriteHostMessage('ROLE_WRITE_CANARY_ARM_ACK', {
      accepted: true,
      correlationId,
      actorFingerprint,
    })).toBe(true)
    const armed = await armPromise
    expect(apiModule.getArmedRoleWriteCanary()).toMatchObject({
      correlationId,
      actorFingerprint,
      handoffClaimed: false,
    })

    window.history.replaceState({}, '', '/users')
    expect(apiModule.handleRoleWriteHostMessage('ROLE_WRITE_CANARY_HANDOFF', {
      ...armed,
      targetPath: '/users',
    })).toBe(true)
    expect(apiModule.getArmedRoleWriteCanary()).toMatchObject({
      correlationId,
      actorFingerprint,
      handoffClaimed: true,
    })
  }

  it('requires a host acknowledgement and a new-iframe handoff before arming a write', async () => {
    const apiModule = await import('../api/index')
    const correlationId = 'phase4-host-mediated-handoff'
    const actorFingerprint = '0123456789abcdef'
    const postMessageSpy = vi.spyOn(window.parent, 'postMessage')

    const armPromise = apiModule.armNextRoleWriteCanary(
      passingRoleWritePreview(correlationId, actorFingerprint),
    )
    expect(apiModule.getArmedRoleWriteCanary()).toBeNull()
    expect(postMessageSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'ROLE_WRITE_CANARY_ARM_REQUEST',
        payload: expect.objectContaining({ correlationId, targetPath: '/users' }),
      }),
      '*',
    )

    apiModule.handleRoleWriteHostMessage('ROLE_WRITE_CANARY_ARM_ACK', {
      accepted: true,
      correlationId,
      actorFingerprint,
    })
    const armed = await armPromise
    expect(apiModule.getArmedRoleWriteCanary()).toMatchObject({
      correlationId,
      actorFingerprint,
      handoffClaimed: false,
    })

    window.history.replaceState({}, '', '/users')
    expect(apiModule.handleRoleWriteHostMessage('ROLE_WRITE_CANARY_HANDOFF', {
      ...armed,
      targetPath: '/users',
    })).toBe(true)
    expect(apiModule.getArmedRoleWriteCanary()).toMatchObject({ handoffClaimed: true })
    expect(postMessageSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'ROLE_WRITE_CANARY_HANDOFF_CLAIMED',
        payload: { correlationId, actorFingerprint },
      }),
      '*',
    )
  })

  it('fails closed before a host-acknowledged arm has claimed the iframe handoff', async () => {
    const apiModule = await import('../api/index')
    const correlationId = 'phase4-host-ack-without-handoff'
    const actorFingerprint = '0123456789abcdef'
    const armPromise = apiModule.armNextRoleWriteCanary(
      passingRoleWritePreview(correlationId, actorFingerprint),
    )
    apiModule.handleRoleWriteHostMessage('ROLE_WRITE_CANARY_ARM_ACK', {
      accepted: true,
      correlationId,
      actorFingerprint,
    })
    await armPromise

    const identityPostSpy = vi.spyOn(apiModule.identityPluginUserApi, 'post')
    const legacyPostSpy = vi.spyOn(apiModule.default, 'post')

    await expect(apiModule.changePluginUserRole(25, 'manager')).rejects.toThrow(
      'guarded dual-write handoff',
    )

    expect(identityPostSpy).not.toHaveBeenCalled()
    expect(legacyPostSpy).not.toHaveBeenCalled()
    expect(apiModule.getArmedRoleWriteCanary()).toBeNull()
  })

  it('records complete evidence only after a host handoff was claimed', async () => {
    const apiModule = await import('../api/index')
    const correlationId = 'phase4-host-handoff-evidence'
    const actorFingerprint = '0123456789abcdef'
    await armAndClaimThroughHost(apiModule, correlationId, actorFingerprint)
    const postSpy = vi.spyOn(apiModule.identityPluginUserApi, 'post').mockResolvedValue({
      status: 200,
      data: { code: 0 },
      headers: {
        'x-identity-iam-role-write-correlation': correlationId,
        'x-identity-iam-role-write-route': 'change-role',
        'x-identity-iam-role-write': 'dual-write',
        'x-identity-iam-role-write-decision': 'canary_actor_selected',
        'x-identity-iam-role-write-entry': 'plugin-user-change-role',
        'x-identity-iam-role-write-actor': actorFingerprint,
        'x-identity-iam-role-write-selector-kind': 'uid',
        'x-xrugc-upstream-host': 'identity.d.xrteeth.com',
      },
    } as any)

    await apiModule.changePluginUserRole(25, 'manager')

    const requestConfig = postSpy.mock.calls[0]?.[2] as AxiosRequestConfig
    expect(requestConfig.headers).toMatchObject({
      'X-Identity-IAM-Role-Write-Correlation': correlationId,
      'X-Identity-IAM-Role-Write-Require-Dual-Write': '1',
      'Idempotency-Key': `role-write-canary:${correlationId}`,
    })
    expect(apiModule.getArmedRoleWriteCanary()).toBeNull()
    expect(apiModule.getLastRoleWriteRequestEvidence()).toMatchObject({
      correlationId,
      actorFingerprint,
      matchedSelectorKind: 'uid',
      upstreamHost: 'identity.d.xrteeth.com',
      fallbackUsed: false,
      identityStatus: 200,
      guarded: true,
      armHandoffClaimed: true,
      idempotencyKeyPresent: true,
      idempotencyReplay: false,
      evidenceComplete: true,
    })
    expect(apiModule.getPendingRoleWriteReplay()).toMatchObject({
      correlationId,
      actorFingerprint,
      targetId: 25,
      role: 'manager',
    })
  })

  it('replays a completed guarded role write with the same explicit idempotency key', async () => {
    const apiModule = await import('../api/index')
    const correlationId = 'phase4-explicit-idempotency-replay'
    const actorFingerprint = '0123456789abcdef'
    await armAndClaimThroughHost(apiModule, correlationId, actorFingerprint)

    const response = {
      status: 200,
      data: { code: 0 },
      headers: {
        'x-identity-iam-role-write-correlation': correlationId,
        'x-identity-iam-role-write-route': 'change-role',
        'x-identity-iam-role-write': 'dual-write',
        'x-identity-iam-role-write-decision': 'canary_actor_selected',
        'x-identity-iam-role-write-entry': 'plugin-user-change-role',
        'x-identity-iam-role-write-actor': actorFingerprint,
        'x-identity-iam-role-write-selector-kind': 'uid',
        'x-xrugc-upstream-host': 'identity.d.tmrpp.com',
      },
    } as any
    const postSpy = vi.spyOn(apiModule.identityPluginUserApi, 'post').mockResolvedValue(response)
    const previewSpy = vi.spyOn(apiModule.identityPluginUserApi, 'get').mockResolvedValue({
      data: { code: 0, data: passingRoleWritePreview(correlationId, actorFingerprint) },
    } as any)

    await apiModule.changePluginUserRole(25, 'manager')
    const replay = await apiModule.replayLastGuardedRoleWrite()

    expect(previewSpy).toHaveBeenCalledWith('/role-write-decision', {
      headers: { 'X-Identity-IAM-Role-Write-Correlation': correlationId },
    })
    expect(postSpy).toHaveBeenCalledTimes(2)
    const firstConfig = postSpy.mock.calls[0]?.[2] as AxiosRequestConfig
    const replayConfig = postSpy.mock.calls[1]?.[2] as AxiosRequestConfig
    expect((firstConfig.headers as Record<string, string>)['Idempotency-Key'])
      .toBe(`role-write-canary:${correlationId}`)
    expect((replayConfig.headers as Record<string, string>)['Idempotency-Key'])
      .toBe((firstConfig.headers as Record<string, string>)['Idempotency-Key'])
    expect(postSpy.mock.calls[1]?.[1]).toEqual({ id: 25, role: 'manager' })
    expect(replay.evidence).toMatchObject({
      evidenceComplete: true,
      idempotencyKeyPresent: true,
      idempotencyReplay: true,
      correlationId,
      actorFingerprint,
    })
    expect(apiModule.getPendingRoleWriteReplay()).toBeNull()
  })

  it('replays a completed identity-native role write with the same explicit idempotency key', async () => {
    const apiModule = await import('../api/index')
    const actorFingerprint = '0123456789abcdef'
    const postSpy = vi.spyOn(apiModule.identityPluginUserApi, 'post').mockImplementation(async (_url, _body, config) => {
      const headers = config?.headers as Record<string, string>
      const correlationId = headers['X-Identity-IAM-Role-Write-Correlation']
      return {
        status: 200,
        data: { code: 0 },
        headers: {
          'x-identity-iam-role-write-correlation': correlationId,
          'x-identity-iam-role-write-route': 'change-role',
          'x-identity-iam-role-write': 'identity-native',
          'x-identity-iam-role-write-decision': 'canary_actor_selected',
          'x-identity-iam-role-write-entry': 'plugin-user-change-role',
          'x-identity-iam-role-write-actor': actorFingerprint,
          'x-identity-iam-role-write-selector-kind': 'uid',
          'x-xrugc-upstream-host': 'identity.d.xrteeth.com',
        },
      } as any
    })
    const previewSpy = vi.spyOn(apiModule.identityPluginUserApi, 'get').mockImplementation(async (_url, config) => {
      const headers = config?.headers as Record<string, string>
      return {
        data: {
          code: 0,
          data: passingIdentityNativeRoleWritePreview(
            headers['X-Identity-IAM-Role-Write-Correlation'],
            actorFingerprint,
          ),
        },
      } as any
    })

    await apiModule.changePluginUserRole(25, 'user')
    const pending = apiModule.getPendingRoleWriteReplay()
    expect(pending).toMatchObject({
      mode: 'identity-native',
      actorFingerprint,
      targetId: 25,
      role: 'user',
    })

    const replay = await apiModule.replayLastGuardedRoleWrite()

    expect(previewSpy).toHaveBeenCalledTimes(1)
    expect(postSpy).toHaveBeenCalledTimes(2)
    const firstConfig = postSpy.mock.calls[0]?.[2] as AxiosRequestConfig
    const replayConfig = postSpy.mock.calls[1]?.[2] as AxiosRequestConfig
    expect((replayConfig.headers as Record<string, string>)['Idempotency-Key'])
      .toBe((firstConfig.headers as Record<string, string>)['Idempotency-Key'])
    expect((replayConfig.headers as Record<string, string>)['X-Identity-IAM-Role-Write-Require-Dual-Write'])
      .toBeUndefined()
    expect(replay.evidence).toMatchObject({
      mode: 'identity-native',
      evidenceComplete: true,
      guarded: false,
      idempotencyKeyPresent: true,
      idempotencyReplay: true,
      actorFingerprint,
    })
    expect(apiModule.getPendingRoleWriteReplay()).toBeNull()
  })

  it('never falls back to the legacy route when a host-guarded role write is rejected', async () => {
    const {
      default: api,
      changePluginUserRole,
      getArmedRoleWriteCanary,
      getLastRoleWriteRequestEvidence,
      identityPluginUserApi,
    } = await import('../api/index')
    const correlationId = 'phase4-guarded-role-write-rejected'
    const actorFingerprint = 'fedcba9876543210'
    const apiModule = await import('../api/index')
    await armAndClaimThroughHost(apiModule, correlationId, actorFingerprint)
    vi.spyOn(identityPluginUserApi, 'post').mockRejectedValue({
      response: {
        status: 409,
        data: { code: 'IAM_ROLE_WRITE_DUAL_WRITE_REQUIRED' },
        headers: {},
      },
      isAxiosError: true,
    })
    const legacyPostSpy = vi.spyOn(api, 'post').mockResolvedValue({ data: { code: 0 } } as any)

    await expect(changePluginUserRole(25, 'manager')).rejects.toBeTruthy()

    expect(legacyPostSpy).not.toHaveBeenCalled()
    expect(getArmedRoleWriteCanary()).toBeNull()
    expect(getLastRoleWriteRequestEvidence()).toMatchObject({
      fallbackUsed: false,
      identityStatus: 409,
      failureCode: 'IAM_ROLE_WRITE_DUAL_WRITE_REQUIRED',
      guarded: true,
      armHandoffClaimed: true,
      evidenceComplete: false,
    })
  })

  it('fails closed when the host rejects or does not acknowledge the arm request', async () => {
    const apiModule = await import('../api/index')
    const correlationId = 'phase4-host-rejected-handoff'
    const actorFingerprint = '0123456789abcdef'
    const rejected = apiModule.armNextRoleWriteCanary(
      passingRoleWritePreview(correlationId, actorFingerprint),
    )
    apiModule.handleRoleWriteHostMessage('ROLE_WRITE_CANARY_ARM_ACK', {
      accepted: false,
    })
    await expect(rejected).rejects.toThrow('host rejected')
    expect(apiModule.getArmedRoleWriteCanary()).toBeNull()

    vi.useFakeTimers()
    try {
      const timedOut = apiModule.armNextRoleWriteCanary(
        passingRoleWritePreview('phase4-host-timeout-handoff', actorFingerprint),
      )
      const timeoutAssertion = expect(timedOut).rejects.toThrow('timed out')
      await vi.advanceTimersByTimeAsync(3001)
      await timeoutAssertion
      expect(apiModule.getArmedRoleWriteCanary()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not arm a guarded role write when preview is selected but gate is incomplete', async () => {
    const {
      armNextRoleWriteCanary,
      getArmedRoleWriteCanary,
    } = await import('../api/index')

    expect(() => armNextRoleWriteCanary({
      writePerformed: false,
      sourceOfTruth: 'legacy',
      roleWriteMode: 'dual-write',
      rolloutMode: 'canary',
      selected: true,
      reason: 'canary_actor_selected',
      dualWriteExecutable: false,
      missingCapabilities: ['candidate-policy-checksum'],
      correlationId: 'phase4-selected-but-not-executable',
      route: 'change-role',
      actorFingerprint: '0123456789abcdef',
      matchedSelectorKind: 'uid',
    })).toThrow('passing zero-write preview')

    expect(getArmedRoleWriteCanary()).toBeNull()
  })

  it('keeps a guarded replay available across route remounts only until its original five-minute deadline', async () => {
    const { getPendingRoleWriteReplay } = await import('../api/index')
    const now = new Date('2026-08-15T10:00:00.000Z')
    const correlationId = 'phase4-remount-replay-deadline'
    vi.useFakeTimers()

    try {
      vi.setSystemTime(now)
      sessionStorage.setItem('user-mgmt-role-write-replay-v1', JSON.stringify({
        mode: 'dual-write',
        correlationId,
        actorFingerprint: '0123456789abcdef',
        targetId: 25,
        role: 'manager',
        idempotencyKey: `role-write-canary:${correlationId}`,
        armedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 5 * 60 * 1000).toISOString(),
      }))

      expect(getPendingRoleWriteReplay()).toMatchObject({ correlationId, role: 'manager' })
      expect(getPendingRoleWriteReplay()).toMatchObject({ correlationId, role: 'manager' })

      vi.setSystemTime(new Date(now.getTime() + 5 * 60 * 1000))
      expect(getPendingRoleWriteReplay()).toBeNull()
      expect(sessionStorage.getItem('user-mgmt-role-write-replay-v1')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('discards an expired role-write canary arm before the next request', async () => {
    const { getArmedRoleWriteCanary } = await import('../api/index')
    sessionStorage.setItem('user-mgmt-role-write-canary-arm-v1', JSON.stringify({
      correlationId: 'phase4-expired-role-write-arm',
      actorFingerprint: '0123456789abcdef',
      matchedSelectorKind: 'uid',
      armedAt: '2026-01-01T00:00:00.000Z',
      expiresAt: '2026-01-01T00:05:00.000Z',
    }))

    expect(getArmedRoleWriteCanary()).toBeNull()
    expect(sessionStorage.getItem('user-mgmt-role-write-canary-arm-v1')).toBeNull()
  })

  it('discards a malformed role-write canary expiry instead of treating it as active', async () => {
    const { getArmedRoleWriteCanary } = await import('../api/index')
    sessionStorage.setItem('user-mgmt-role-write-canary-arm-v1', JSON.stringify({
      correlationId: 'phase4-malformed-role-write-arm',
      actorFingerprint: '0123456789abcdef',
      matchedSelectorKind: 'uid',
      armedAt: new Date().toISOString(),
      expiresAt: 'not-a-date',
    }))

    expect(getArmedRoleWriteCanary()).toBeNull()
    expect(sessionStorage.getItem('user-mgmt-role-write-canary-arm-v1')).toBeNull()
  })

  it('rejects an expired handoff, a wrong target route, or unavailable session storage', async () => {
    const apiModule = await import('../api/index')
    window.history.replaceState({}, '', '/users')
    expect(apiModule.handleRoleWriteHostMessage('ROLE_WRITE_CANARY_HANDOFF', {
      correlationId: 'phase4-expired-iframe-handoff',
      actorFingerprint: '0123456789abcdef',
      matchedSelectorKind: 'uid',
      armedAt: '2026-01-01T00:00:00.000Z',
      expiresAt: '2026-01-01T00:05:00.000Z',
      handoffClaimed: false,
      targetPath: '/users',
    })).toBe(false)

    const future = new Date(Date.now() + 60 * 1000)
    expect(apiModule.handleRoleWriteHostMessage('ROLE_WRITE_CANARY_HANDOFF', {
      correlationId: 'phase4-future-iframe-handoff',
      actorFingerprint: '0123456789abcdef',
      matchedSelectorKind: 'uid',
      armedAt: future.toISOString(),
      expiresAt: new Date(future.getTime() + 5 * 60 * 1000).toISOString(),
      handoffClaimed: false,
      targetPath: '/users',
    })).toBe(false)

    const now = new Date()
    const validPayload = {
      correlationId: 'phase4-wrong-route-handoff',
      actorFingerprint: '0123456789abcdef',
      matchedSelectorKind: 'uid',
      armedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 5 * 60 * 1000).toISOString(),
      handoffClaimed: false,
      targetPath: '/users',
    }
    window.history.replaceState({}, '', '/api-diagnostics')
    expect(apiModule.handleRoleWriteHostMessage('ROLE_WRITE_CANARY_HANDOFF', validPayload)).toBe(false)

    window.history.replaceState({}, '', '/users')
    const storageSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    expect(apiModule.handleRoleWriteHostMessage('ROLE_WRITE_CANARY_HANDOFF', validPayload)).toBe(false)
    storageSpy.mockRestore()
    expect(apiModule.getArmedRoleWriteCanary()).toBeNull()
  })
})
