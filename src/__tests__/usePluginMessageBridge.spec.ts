import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePluginMessageBridge } from '../composables/usePluginMessageBridge'

const origin = 'http://localhost:3001'
let parent: Window
const post = vi.fn()
function message(type: string, token?: string, from = origin, source = parent) {
  window.dispatchEvent(
    new MessageEvent('message', { source, origin: from, data: { type, payload: { token } } }),
  )
}

function start() {
  const onInit = vi.fn()
  const onConnected = vi.fn()
  const onTokenUpdate = vi.fn()
  const onDestroy = vi.fn()
  let bridge!: ReturnType<typeof usePluginMessageBridge>
  const wrapper = mount(
    defineComponent({
      setup() {
        bridge = usePluginMessageBridge({ onInit, onConnected, onTokenUpdate, onDestroy })
        return () => null
      },
    }),
  )
  return { wrapper, onInit, onConnected, onDestroy, onTokenUpdate, bridge }
}

describe('iframe session lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    post.mockClear()
    parent = { postMessage: post } as unknown as Window
    vi.stubGlobal('parent', parent)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('waits for a valid parent INIT, pins its origin and clears session on destroy', () => {
    const { wrapper, bridge, onInit, onTokenUpdate, onDestroy } = start()
    expect(post.mock.calls[0]?.[0].type).toBe('PLUGIN_READY')
    message('TOKEN_UPDATE', 'early')
    message('INIT', '   ')
    message('INIT', 'other frame', origin, window)
    message('INIT', 'invalid origin', 'null')
    expect(onInit).not.toHaveBeenCalled()
    expect(onTokenUpdate).not.toHaveBeenCalled()
    expect(bridge.isReady.value).toBe(false)
    vi.advanceTimersByTime(500)
    expect(post).toHaveBeenCalledTimes(2)
    message('INIT', 'current')
    expect(onInit).toHaveBeenCalledTimes(1)
    expect(bridge.isReady.value).toBe(true)
    vi.advanceTimersByTime(20000)
    expect(post).toHaveBeenCalledTimes(2)
    bridge.postResponse({})
    expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'RESPONSE' }), origin)
    message('TOKEN_UPDATE', 'different host', 'http://localhost:4000')
    message('TOKEN_UPDATE', 'renewed')
    expect(onTokenUpdate).toHaveBeenCalledTimes(1)
    expect(bridge.token.value).toBe('renewed')
    message('DESTROY')
    message('TOKEN_UPDATE', 'expired')
    expect(bridge.token.value).toBeNull()
    expect(onDestroy).toHaveBeenCalledTimes(1)
    wrapper.unmount()
    expect(onDestroy).toHaveBeenCalledTimes(1)
  })

  it('bounds retries, accepts late INIT and announces again on a real remount', () => {
    const { wrapper, bridge, onDestroy } = start()
    vi.advanceTimersByTime(16000)
    expect(bridge.initTimedOut.value).toBe(true)
    expect(post).toHaveBeenCalledTimes(4)
    message('INIT', 'arrived')
    expect(bridge.initTimedOut.value).toBe(false)
    wrapper.unmount()
    expect(onDestroy).toHaveBeenCalledTimes(1)
    const next = start()
    expect(post).toHaveBeenCalledTimes(5)
    next.wrapper.unmount()
    vi.advanceTimersByTime(16000)
    expect(post).toHaveBeenCalledTimes(5)
  })

  it('uses only visible time for retries and keeps the same budget across tab switches', () => {
    let hidden = false
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
    function setHidden(value: boolean) {
      hidden = value
      document.dispatchEvent(new Event('visibilitychange'))
    }
    const { wrapper, bridge } = start()
    try {
      vi.advanceTimersByTime(400)
      setHidden(true)
      vi.advanceTimersByTime(40_000)
      expect(bridge.initTimedOut.value).toBe(false)
      expect(post).toHaveBeenCalledTimes(1)
      setHidden(false)
      vi.advanceTimersByTime(99)
      expect(post).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(1)
      expect(post).toHaveBeenCalledTimes(2)
      vi.advanceTimersByTime(14_400)
      setHidden(true)
      vi.advanceTimersByTime(60_000)
      setHidden(false)
      vi.advanceTimersByTime(99)
      expect(bridge.initTimedOut.value).toBe(false)
      vi.advanceTimersByTime(1)
      expect(bridge.initTimedOut.value).toBe(true)
      expect(post).toHaveBeenCalledTimes(4)
    } finally {
      wrapper.unmount()
    }
  })

  it('can finish a background handshake and never retries after completion or disposal', () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const { wrapper, bridge } = start()
    expect(post).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(20_000)
    expect(bridge.initTimedOut.value).toBe(false)
    message('INIT', 'valid')
    expect(bridge.isReady.value).toBe(true)
    wrapper.unmount()
    const next = start()
    next.wrapper.unmount()
    const count = post.mock.calls.length
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(20_000)
    expect(post).toHaveBeenCalledTimes(count)
    expect(next.bridge.initTimedOut.value).toBe(false)
  })

  it('acknowledges the current INIT after setup and never reapplies a duplicate', () => {
    const { wrapper, bridge, onInit, onConnected } = start()
    const ready = post.mock.calls[0][0]
    expect(ready.payload.initAck).toBe(true)
    vi.advanceTimersByTime(500)
    expect(post.mock.calls[1][0].id).toBe(ready.id)
    const deliver = (requestId: string, token: string) =>
      window.dispatchEvent(new MessageEvent('message', {
        source: parent, origin, data: { type: 'INIT', id: 'init', requestId, payload: { token } },
      }))
    deliver('old-document', 'previous')
    deliver(ready.id, ' ')
    expect(bridge.isReady.value).toBe(false)
    expect(post).toHaveBeenCalledTimes(2)
    deliver(ready.id, 'first')
    expect(bridge.isReady.value).toBe(true)
    message('TOKEN_UPDATE', 'rotated')
    deliver(ready.id, 'first')
    expect(onInit).toHaveBeenCalledTimes(1)
    expect(onConnected).toHaveBeenCalledTimes(2)
    expect(bridge.token.value).toBe('rotated')
    expect(post).toHaveBeenCalledTimes(4)
    for (const call of post.mock.calls.slice(2)) {
      expect(call[0]).toMatchObject({ type: 'INIT_ACK', requestId: ready.id })
      expect(call[0].payload).toBeUndefined()
      expect(call[1]).toBe(origin)
    }
    expect(onInit.mock.invocationCallOrder[0]).toBeLessThan(post.mock.invocationCallOrder[2])
    expect(post.mock.invocationCallOrder[2]).toBeLessThan(onConnected.mock.invocationCallOrder[0])
    message('DESTROY')
    deliver(ready.id, 'stale')
    vi.advanceTimersByTime(20_000)
    expect(post).toHaveBeenCalledTimes(4)
    expect(bridge.token.value).toBeNull()
    expect(bridge.isReady.value).toBe(false)
    wrapper.unmount()
  })
})
