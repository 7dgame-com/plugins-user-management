import { afterEach, describe, expect, it, vi } from 'vitest'

describe('embedded credentials', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.resetModules()
    localStorage.clear()
  })

  it('isolates embedded credentials from standalone sessions and other frames', async () => {
    const standalone = await import('../utils/token')
    standalone.setToken('standalone')
    standalone.setRefreshToken('standalone-refresh')
    vi.stubGlobal('self', {})
    vi.resetModules()
    const embedded = await import('../utils/token')
    expect(embedded.isInIframe()).toBe(true)
    expect(embedded.getToken()).toBeNull()
    expect(embedded.getRefreshToken()).toBeNull()
    embedded.setToken('ephemeral')
    embedded.setRefreshToken('ephemeral-refresh')
    expect(embedded.getToken()).toBe('ephemeral')
    expect(standalone.getToken()).toBe('standalone')
    expect(standalone.getRefreshToken()).toBe('standalone-refresh')
    vi.resetModules()
    const freshFrame = await import('../utils/token')
    expect(freshFrame.getToken()).toBeNull()
    embedded.removeAllTokens()
    expect(standalone.getToken()).toBe('standalone')
    expect(standalone.getRefreshToken()).toBe('standalone-refresh')
  })
})
