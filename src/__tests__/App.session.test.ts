import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App.vue'
import { useAuthSession } from '../composables/useAuthSession'
import { usePermissions } from '../composables/usePermissions'
import { getRefreshToken, getToken, removeAllTokens, setRefreshToken } from '../utils/token'

vi.hoisted(() => {
  // Instantiate the real token store as an iframe, isolated from localStorage.
  vi.stubGlobal('self', {})
  vi.stubGlobal('parent', { postMessage: vi.fn() })
})
const { verify, clearCanary } = vi.hoisted(() => ({ verify: vi.fn(), clearCanary: vi.fn() }))
vi.mock('../api', () => ({
  verifyCurrentToken: verify,
  clearArmedRoleWriteCanary: clearCanary,
  invalidatePendingSessionRequests: vi.fn(),
  handleRoleWriteHostMessage: vi.fn(),
}))

vi.mock('../composables/useTheme', () => ({ setThemeFromConfig: vi.fn() }))
vi.mock('../composables/usePageFailure', () => ({
  usePageFailure: () => ({ failedRoute: '', retryPage: vi.fn() }),
}))
vi.mock('vue-router', () => ({ useRoute: () => ({ matched: [{}], fullPath: '/users', meta: { requiresPermission: 'update-user' } }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (s: string) => s }) }))

const token = (uid: number, revision = 1, session_version?: number) =>
  'test.' + btoa(JSON.stringify({ uid, revision, session_version })) + '.test'
const verified = (id: number, roles = ['root']) => ({ data: { code: 0, data: { id, roles } } })
function deferVerification() {
  let resolve!: (result: ReturnType<typeof verified>) => void
  verify.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  return (id: number, roles?: string[]) => resolve(verified(id, roles))
}
function send(type: string, value?: string) {
  window.dispatchEvent(new MessageEvent('message', {
    source: window.parent, origin: 'http://localhost:3001',
    data: { type, payload: { token: value } },
  }))
}
const session = useAuthSession()
const permissions = usePermissions()
const mountApp = () => mount(App, {
  global: { mocks: { $t: (key: string) => key }, stubs: { RouterView: { template: '<input name="draft" />' } } },
})
let app: ReturnType<typeof mountApp>

beforeEach(async () => {
  localStorage.clear()
  session.resetSession()
  verify.mockReset().mockResolvedValueOnce(verified(7))
  removeAllTokens()
  app = mountApp()
  send('INIT', token(7))
  await flushPromises()
  await app.get('input').setValue('unfinished')
  setRefreshToken('old-refresh')
  clearCanary.mockClear()
})

afterEach(() => {
  app.unmount()
  removeAllTokens()
  session.resetSession()
  localStorage.clear()
})

describe('host permission changes', () => {
  it('does not open a protected route solely from another tab’s cached credentials', async () => {
    app.unmount()
    session.resetSession()
    verify.mockClear()
    app = mountApp()
    await flushPromises()
    expect(verify).not.toHaveBeenCalled()
    expect(app.find('input').exists()).toBe(false)
  })

  it('accepts INIT from the current frame once and ignores persisted bootstrap payloads', async () => {
    app.unmount()
    session.resetSession()
    verify.mockClear().mockResolvedValueOnce(verified(7))
    Object.assign(window, { __EARLY_INIT_PAYLOAD__: { token: token(8) } })
    try {
      app = mountApp()
      await flushPromises()
      expect(verify).not.toHaveBeenCalled()
      send('INIT', token(7))
      send('INIT', token(7))
      await flushPromises()
      expect(verify).toHaveBeenCalledOnce()
      expect(permissions.hasAny()).toBe(true)
      expect(getToken()).toBe(token(7))
    } finally {
      Reflect.deleteProperty(window, '__EARLY_INIT_PAYLOAD__')
    }
  })

  it('isolates the draft and operator from standalone storage refreshes and account changes', async () => {
    for (const external of [token(7, 2, 0), token(8)]) {
      localStorage.setItem('user-mgmt-token', external)
      window.dispatchEvent(new StorageEvent('storage'))
      await flushPromises()
      expect(app.get('input').element.value).toBe('unfinished')
      expect(verify).toHaveBeenCalledOnce()
      expect(getToken()).toBe(token(7))
      expect(getRefreshToken()).toBe('old-refresh')
    }
    send('DESTROY')
    expect(getToken()).toBeNull()
    expect(localStorage.getItem('user-mgmt-token')).toBe(token(8))
  })

  it('drops the draft when the same uid receives a new session version', async () => {
    const confirm = deferVerification()
    send('TOKEN_UPDATE', token(7, 2, 1))
    expect(permissions.hasAny()).toBe(false)
    await flushPromises()
    confirm(7)
    await flushPromises()
    expect(app.get('input').element.value).toBe('')
  })

  it.each(['INIT', 'TOKEN_UPDATE'])('removes old privileges synchronously when %s switches operators', async type => {
    const stale = deferVerification()
    send('TOKEN_UPDATE', token(7, 2))
    const current = deferVerification()
    send(type, token(8))
    expect(getToken()).toBe(token(8))
    expect(getRefreshToken()).toBeNull()
    expect(clearCanary).toHaveBeenCalledOnce()
    expect(permissions.can('update-user')).toBe(false)
    expect(session.user.value).toBeNull()
    stale(7)
    await flushPromises()
    expect(app.find('input').exists()).toBe(false)
    expect(session.loading.value).toBe(true)
    current(8, ['admin'])
    await flushPromises()
    expect(app.find('[role="alert"]').exists()).toBe(true)
    expect(permissions.hasAny()).toBe(false)
  })

  it.each(['TOKEN_UPDATE', 'INIT', 'DESTROY'])('ignores late root verification after an empty %s', async type => {
    const stale = deferVerification()
    send('TOKEN_UPDATE', token(7, 2))
    send(type, '')
    expect(getToken()).toBeNull()
    expect(getRefreshToken()).toBeNull()
    expect(permissions.hasAny()).toBe(false)
    expect(session.loading.value).toBe(false)
    stale(7)
    await flushPromises()
    expect(session.user.value).toBeNull()
    expect(session.loaded.value).toBe(false)
    expect(app.find('input').exists()).toBe(false)
    verify.mockResolvedValueOnce(verified(8))
    send('INIT', token(8))
    await flushPromises()
    expect(session.user.value?.id).toBe(8)
    expect(app.get('input').element.value).toBe('')
  })

  it('keeps the draft during a same-actor refresh, then revokes access on failure', async () => {
    const current = deferVerification()
    send('TOKEN_UPDATE', token(7, 2))
    await flushPromises()
    expect(app.get('input').element.value).toBe('unfinished')
    current(7)
    await flushPromises()
    expect(app.get('input').element.value).toBe('unfinished')
    expect(clearCanary).not.toHaveBeenCalled()
    expect(getRefreshToken()).toBe('old-refresh')
    verify.mockRejectedValueOnce(new Error('unavailable'))
    send('TOKEN_UPDATE', token(7, 3))
    await flushPromises()
    expect(app.find('input').exists()).toBe(false)
    expect(permissions.hasAny()).toBe(false)
  })

  it('does not grant access from a failed verification envelope with stale role data', async () => {
    verify.mockResolvedValueOnce({ data: { code: 4010, data: { id: 7, roles: ['root'] } } })
    send('TOKEN_UPDATE', token(7, 2))
    await flushPromises()
    expect(permissions.hasAny()).toBe(false)
    expect(app.find('input').exists()).toBe(false)
  })
})
