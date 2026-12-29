import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import Register from '../views/Register.vue'
import { registrationPageFor } from '../utils/registrationPage'
import i18n from '../i18n'
import router from '../router'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('invitation bookmark retirement', () => {
  it('clears old invitation and return data on initial and repeated navigation', async () => {
    for (const original of ['/register?invite=private&redirect=https://example.org#token', '/register?token=again']) {
      await router.replace(original)
      expect(router.currentRoute.value.fullPath).toBe('/register')
      expect(router.currentRoute.value.meta.public).toBe(true)
    }
  })

  it('shows only localized instructions on an unpaired site without asking for credentials', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const wrapper = mount(Register, { global: { plugins: [i18n] } })
    expect(wrapper.text()).toContain('微信小程序')
    expect(wrapper.text()).toContain('管理员')
    expect(wrapper.find('a, input, form, button').exists()).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('links only the current and historical trial hosts to the gated main page', () => {
    expect(registrationPageFor('https://user-manager.d.p.01xr.com')).toBe('https://d.dev.xrugc.com/site/register')
    expect(registrationPageFor('https://user-manager.d.plugins.xrugc.com')).toBe('https://d.dev.xrugc.com/site/register')
    for (const origin of [
      'http://user-manager.d.p.01xr.com',
      'https://user-manager.d.p.01xr.com.invalid',
      'http://user-manager.d.plugins.xrugc.com',
      'https://user-manager.d.plugins.xrugc.com.invalid',
      'https://user-manager.plugins.xrugc.com',
      'http://127.0.0.1:3003',
    ]) expect(registrationPageFor(origin)).toBeNull()
  })

  it('keeps invitation history and revocation without creating or copying links', () => {
    const src = readFileSync('src/views/InvitationList.vue', 'utf8')
    expect(src).toContain('listPluginInvitationRecords(row.code)')
    expect(src).toContain('/delete-invitation')
    expect(src).not.toMatch(/register\?invite|copyLink|clipboard|create-invitation/)
  })
})
