import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { describe, expect, it, vi } from 'vitest'
import { usePageFailure } from '../composables/usePageFailure'

function setup(load: () => Promise<{ default: typeof Page }>, initial = '/') {
  const history = createMemoryHistory()
  history.push(initial)
  const router = createRouter({
    history,
    routes: [
      { path: '/', component: Page },
      { path: '/details', component: load },
      { path: '/other', component: Page },
    ],
  })
  let view!: ReturnType<typeof usePageFailure>
  const wrapper = mount(
    defineComponent({
      setup() {
        view = usePageFailure()
        return () => h('div')
      },
    }),
    { global: { plugins: [router] } },
  )
  return { router, wrapper, view }
}
const Page = defineComponent({ render: () => h('div') })

describe('lazy navigation recovery', () => {
  it('keeps the original stylesheet and waits for an explicit retry after two failures', async () => {
    vi.useFakeTimers()
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = '/assets/index-Qwer1234.css'
    link.nonce = 'test-only'
    document.head.append(link)
    const update = vi.spyOn(link, 'setAttribute')
    const { router, view, wrapper } = setup(async () => ({ default: Page }))
    try {
      await router.isReady()
      link.dispatchEvent(new Event('error'))
      await vi.advanceTimersByTimeAsync(350)
      expect(update).toHaveBeenCalledTimes(1)
      link.dispatchEvent(new Event('error'))
      await vi.advanceTimersByTimeAsync(3000)
      expect(update).toHaveBeenCalledTimes(1)
      expect(view.failedRoute.value).toBe('/')
      expect(document.documentElement.hasAttribute('data-missing-style')).toBe(true)
      view.retryPage()
      view.retryPage()
      expect(update).toHaveBeenCalledTimes(2)
      expect(link.nonce).toBe('test-only')
      link.dispatchEvent(new Event('load'))
      expect(document.documentElement.hasAttribute('data-missing-style')).toBe(false)
      expect(view.failedRoute.value).toBe('')
    } finally {
      wrapper.unmount()
      link.remove()
      vi.useRealTimers()
    }
  })

  it('leaves unrelated links alone and cancels pending stylesheet work on unmount', async () => {
    vi.useFakeTimers()
    const { router, wrapper } = setup(async () => ({ default: Page }))
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    document.head.append(link)
    const rejected = vi.fn()
    link.addEventListener('error', rejected)
    const update = vi.spyOn(link, 'setAttribute')
    try {
      await router.isReady()
      for (const href of ['https://external.test/assets/index-Qwer1234.css', '/assets/custom.css']) {
        link.href = href
        link.dispatchEvent(new Event('error'))
      }
      link.href = '/assets/List-Qwer1234.css'
      link.dispatchEvent(new Event('error'))
      expect(rejected).toHaveBeenCalledTimes(2)
      wrapper.unmount()
      await vi.advanceTimersByTimeAsync(1000)
      expect(update).not.toHaveBeenCalled()
      link.dispatchEvent(new Event('error'))
      expect(rejected).toHaveBeenCalledTimes(3)
    } finally {
      if (wrapper.exists()) wrapper.unmount()
      link.remove()
      vi.useRealTimers()
    }
  })

  it.each(['recover', 'offline', 'navigate', 'unmount'])('bounds a cold import retry: %s', async (mode) => {
    vi.useFakeTimers()
    const failure = new TypeError('Failed to fetch dynamically imported module: /assets/page.js')
    const load = vi.fn().mockRejectedValueOnce(failure)
    if (mode === 'offline') load.mockRejectedValue(failure)
    else load.mockResolvedValue({ default: Page })
    const target = '/details?item=7#field'
    const { router, view, wrapper } = setup(load, target)
    try {
      await flushPromises()
      expect(view.failedRoute.value).toBe('')
      expect(load).toHaveBeenCalledTimes(1)
      if (mode === 'unmount') wrapper.unmount()
      if (mode === 'navigate') await router.push('/other')
      await vi.advanceTimersByTimeAsync(2000)
      await flushPromises()
      expect(load).toHaveBeenCalledTimes(mode === 'recover' || mode === 'offline' ? 2 : 1)
      expect(view.failedRoute.value).toBe(mode === 'offline' ? target : '')
      if (mode === 'recover') expect(router.currentRoute.value.fullPath).toBe(target)
      if (mode === 'navigate') expect(router.currentRoute.value.path).toBe('/other')
    } finally {
      if (mode !== 'unmount') wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it('preserves a failed URL for retry with its query and anchor', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error('chunk unavailable'))
      .mockResolvedValue({ default: Page })
    const { router, view, wrapper } = setup(load)
    await router.isReady()
    const target = '/details?item=7#field'
    await expect(router.push(target)).rejects.toThrow('chunk unavailable')
    expect(view.failedRoute.value).toBe(target)
    expect(router.currentRoute.value.path).toBe('/')
    view.retryPage()
    await flushPromises()
    expect(view.failedRoute.value).toBe('')
    expect(router.currentRoute.value.fullPath).toBe(target)
    wrapper.unmount()
  })

  it('does not reopen the error after a later page is active', async () => {
    let reject!: (reason: Error) => void
    const load = vi.fn(
      () =>
        new Promise<{ default: typeof Page }>((_, fail) => {
          reject = fail
        }),
    )
    const { router, view, wrapper } = setup(load)
    await router.isReady()
    const abandoned = router.push('/details')
    await flushPromises()
    await router.push('/other')
    reject(new Error('old chunk failed'))
    await abandoned.catch(() => undefined)
    expect(view.failedRoute.value).toBe('')
    expect(router.currentRoute.value.path).toBe('/other')
    wrapper.unmount()
  })
})
