import { beforeEach, describe, expect, it, vi } from 'vitest'

const verifyCurrentToken = vi.fn()

vi.mock('../api/index', () => ({
  verifyCurrentToken,
}))

describe('useAuthSession', () => {
  beforeEach(() => {
    vi.resetModules()
    verifyCurrentToken.mockReset()
  })

  it('marks the session as root-capable only when verify-token returns the root role', async () => {
    verifyCurrentToken.mockResolvedValue({
      data: {
        data: {
          id: 7,
          username: 'root-user',
          nickname: 'Root',
          roles: ['root'],
        },
      },
    })

    const { useAuthSession } = await import('../composables/useAuthSession')
    const session = useAuthSession()

    await session.fetchSession(true)

    expect(session.user.value).toEqual({
      id: 7,
      username: 'root-user',
      nickname: 'Root',
      roles: ['root'],
    })
    expect(session.isRootUser.value).toBe(true)
    expect(session.isAdminUser.value).toBe(false)
    expect(session.hasRootAccess.value).toBe(true)
  })

  it('keeps admin users outside the local root-only matrix', async () => {
    verifyCurrentToken.mockResolvedValue({
      data: {
        data: {
          id: 8,
          username: 'admin-user',
          nickname: 'Admin',
          roles: ['admin'],
        },
      },
    })

    const { useAuthSession } = await import('../composables/useAuthSession')
    const session = useAuthSession()

    await session.fetchSession(true)

    expect(session.user.value).toEqual({
      id: 8,
      username: 'admin-user',
      nickname: 'Admin',
      roles: ['admin'],
    })
    expect(session.isRootUser.value).toBe(false)
    expect(session.isAdminUser.value).toBe(true)
    expect(session.hasRootAccess.value).toBe(false)
  })

  it('keeps non-admin users outside the local management matrix', async () => {
    verifyCurrentToken.mockResolvedValue({
      data: {
        data: {
          id: 11,
          username: 'manager-user',
          roles: ['manager', 'user'],
        },
      },
    })

    const { useAuthSession } = await import('../composables/useAuthSession')
    const session = useAuthSession()

    await session.fetchSession(true)

    expect(session.user.value).toEqual({
      id: 11,
      username: 'manager-user',
      roles: ['manager', 'user'],
    })
    expect(session.isRootUser.value).toBe(false)
    expect(session.isAdminUser.value).toBe(false)
    expect(session.hasRootAccess.value).toBe(false)
  })

  it('discards a late privileged response after the current verification failed', async () => {
    let resolve!: (value: unknown) => void
    verifyCurrentToken.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    verifyCurrentToken.mockRejectedValueOnce(new Error('unavailable'))
    const { useAuthSession } = await import('../composables/useAuthSession')
    const session = useAuthSession()
    const stale = session.fetchSession(true)
    await expect(session.fetchSession(true)).rejects.toThrow('unavailable')
    resolve({ data: { data: { id: 7, roles: ['root'] } } })
    await stale
    expect(session.user.value).toBeNull()
    expect(session.loaded.value).toBe(false)
  })

  it('ignores a late response from a superseded verification, even if that response granted root', async () => {
    const { useAuthSession } = await import('../composables/useAuthSession')
    const session = useAuthSession()
    let finish!: (body: unknown) => void
    verifyCurrentToken.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    verifyCurrentToken.mockResolvedValueOnce({ data: { id: 2, username: 'latest', roles: ['user'] } })
    const old = session.fetchSession()
    await session.fetchSession(true)
    finish({ data: { id: 1, username: 'obsolete', roles: ['root'] } })
    await old
    expect(session.user.value?.username).toBe('latest')
    expect(session.user.value?.roles).toEqual(['user'])
    expect(session.loading.value).toBe(false)
  })

  it('shares the newest request and keeps the session cleared after teardown', async () => {
    const { useAuthSession } = await import('../composables/useAuthSession')
    const session = useAuthSession()
    let fail!: (reason: Error) => void
    let finish!: (body: unknown) => void
    verifyCurrentToken.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject
      }),
    )
    verifyCurrentToken.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    const old = session.fetchSession()
    const latest = session.fetchSession(true)
    fail(new Error('expired request'))
    await old
    expect(session.loading.value).toBe(true)
    const shared = session.fetchSession()
    expect(verifyCurrentToken).toHaveBeenCalledTimes(2)
    session.resetSession()
    finish({ data: { id: 2, username: 'obsolete', roles: ['root'] } })
    await Promise.all([shared, latest])
    expect(session.loaded.value).toBe(false)
    expect(session.loading.value).toBe(false)
    expect(session.failed.value).toBe(false)
    expect(session.user.value).toBeNull()
  })

  it.each([
    { code: 1, data: { id: 2, roles: ['root'] } },
    { code: 0, data: { roles: ['root'] } },
    { code: 0, data: { id: -1, roles: ['root'] } },
  ])('keeps invalid verification responses out of the session', async (body) => {
    const { useAuthSession } = await import('../composables/useAuthSession')
    const session = useAuthSession()
    verifyCurrentToken.mockResolvedValueOnce({ data: body })
    await expect(session.fetchSession()).rejects.toThrow()
    expect(session.user.value).toBeNull()
    expect(session.loaded.value).toBe(false)
    expect(session.failed.value).toBe(true)
  })
})
