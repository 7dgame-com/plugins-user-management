import { ref, onMounted, onBeforeUnmount } from 'vue'
import { bindParentOrigin, isParentMessage, parentTarget } from '../utils/hostOrigin'

// ── Types ───────────────────────────────────────────────────

/** Standard message envelope for iframe ↔ host communication. */
export interface StandardMessage {
  type: string
  id: string
  payload?: Record<string, unknown>
  requestId?: string
}

/** Callback signature for registered message handlers. */
export type MessageHandler = (payload: unknown, msg: StandardMessage) => void

export interface UsePluginMessageBridgeOptions {
  /** INIT 消息回调 */
  onInit?: (payload: { token: string; config: Record<string, unknown> }) => void
  /** 在回执之后同步当前页面。重送回执时不重复执行 onInit。 */
  onConnected?: () => void
  /** TOKEN_UPDATE 消息回调 */
  onTokenUpdate?: (token: string) => void
  /** DESTROY 消息回调 */
  onDestroy?: () => void
}

export interface UsePluginMessageBridgeReturn {
  /** 插件是否已完成握手（收到 INIT） */
  isReady: import('vue').Ref<boolean>
  /** 当前 JWT token */
  token: import('vue').Ref<string | null>
  /** 插件配置（来自 INIT payload） */
  config: import('vue').Ref<Record<string, unknown>>
  /** 主站未及时回应，页面应提供明确的重连入口 */
  initTimedOut: import('vue').Ref<boolean>
  /** 发送消息到主系统 */
  postMessage: (type: string, payload?: Record<string, unknown>) => void
  /** 发送 RESPONSE 消息，自动附加 requestId */
  postResponse: (payload: Record<string, unknown>, requestId?: string) => void
  /** 注册自定义消息处理器 */
  onMessage: (type: string, handler: MessageHandler) => void
}

// ── Helpers ─────────────────────────────────────────────────

/** Generate a unique message ID. */
function genId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

// Use the same foreground budget as the host. A suspended tab must not
// spend its retries, and a delayed timer must not trigger a burst of READYs.
function waitForHost(retry: () => void, timeout: () => void) {
  const retries = [500, 2000, 5000]
  const deadline = 15_000
  let next = 0
  let elapsed = 0
  let since = 0
  let timer: number | undefined

  function cancel() {
    document.removeEventListener('visibilitychange', sync)
    window.clearTimeout(timer)
    timer = undefined
  }

  function sync() {
    const now = performance.now()
    if (timer !== undefined) {
      window.clearTimeout(timer)
      timer = undefined
      elapsed += now - since
    }
    if (document.hidden) return
    if (elapsed >= deadline) {
      cancel()
      timeout()
      return
    }

    const previous = next
    while (elapsed >= (retries[next] ?? deadline)) next++
    since = now
    timer = window.setTimeout(sync, Math.ceil((retries[next] ?? deadline) - elapsed))
    if (next !== previous) retry()
  }

  document.addEventListener('visibilitychange', sync)
  sync()
  return cancel
}

// ── Composable ──────────────────────────────────────────────

/**
 * Unified plugin communication bridge composable.
 *
 * Lifecycle:
 *  1. onMounted  → register message listener → send PLUGIN_READY
 *  2. INIT       → store token/config → isReady = true → call onInit
 *  3. TOKEN_UPDATE → update token → call onTokenUpdate
 *  4. DESTROY    → clear state → call onDestroy
 *  5. REQUEST    → track lastRequestId → route to user handler
 *  6. onBeforeUnmount → remove all event listeners
 */
export function usePluginMessageBridge(
  options?: UsePluginMessageBridgeOptions,
): UsePluginMessageBridgeReturn {
  const isReady = ref(false)
  const token = ref<string | null>(null)
  const config = ref<Record<string, unknown>>({})

  let readyId: string | undefined
  const initTimedOut = ref(false)
  let cancelWait: (() => void) | undefined

  function stopWaiting() {
    cancelWait?.()
    cancelWait = undefined
    initTimedOut.value = false
  }

  const handlers = new Map<string, MessageHandler>()

  /** The id of the last received REQUEST, used for RESPONSE pairing. */
  let lastRequestId: string | undefined

  // ── Outgoing ────────────────────────────────────────────

  /** Send a message to the parent window using the standard envelope format. */
  const postMessage = (type: string, payload?: Record<string, unknown>) => {
    const msg: StandardMessage = { type, id: genId() }
    if (payload !== undefined) {
      msg.payload = payload
    }
    window.parent.postMessage(msg, parentTarget())
  }

  /**
   * Send a RESPONSE message.
   * If `requestId` is provided it is used directly; otherwise the
   * automatically tracked `lastRequestId` is attached.
   */
  const postResponse = (payload: Record<string, unknown>, requestId?: string) => {
    const msg: StandardMessage = { type: 'RESPONSE', id: genId(), payload }
    const rid = requestId ?? lastRequestId
    if (rid !== undefined) {
      msg.requestId = rid
    }
    window.parent.postMessage(msg, parentTarget())
  }

  // ── Incoming ────────────────────────────────────────────

  /** Register a handler for a specific incoming message type. */
  const onMessage = (type: string, handler: MessageHandler) => {
    handlers.set(type, handler)
  }

  // ── Built-in handlers ───────────────────────────────────

  function handleInit(payload: Record<string, unknown>, event: MessageEvent) {
    bindParentOrigin(event)
    token.value = String(payload.token).trim()
    config.value =
      payload.config && typeof payload.config === 'object' ? (payload.config as Record<string, unknown>) : {}
    options?.onInit?.({ token: token.value, config: config.value })
    isReady.value = true
    stopWaiting()
  }

  function handleTokenUpdate(payload: Record<string, unknown>) {
    token.value = String(payload.token).trim()
    options?.onTokenUpdate?.(token.value)
  }

  function handleDestroy() {
    readyId = undefined
    stopWaiting()
    lastRequestId = undefined
    options?.onDestroy?.()
    isReady.value = false
    token.value = null
    config.value = {}
  }

  // ── Core message router ─────────────────────────────────

  function handleMessage(event: MessageEvent) {
    try {
      if (!isParentMessage(event)) return

      const msg = event.data as StandardMessage
      if (!msg || typeof msg.type !== 'string') return
      if (!isReady.value && msg.type !== 'INIT' && msg.type !== 'DESTROY') return
      if (msg.type === 'INIT' || msg.type === 'TOKEN_UPDATE') {
        if (typeof msg.payload?.token !== 'string') return
        if (!msg.payload.token.trim()) {
          // An explicit logout revokes the current frame synchronously. Ignore
          // late messages belonging to a previous iframe handshake.
          const staleInit = msg.type === 'INIT' && msg.requestId !== undefined && msg.requestId !== readyId
          if (isReady.value && !staleInit) handleDestroy()
          return
        }
      }

      // Track REQUEST id for RESPONSE pairing
      if (msg.type === 'REQUEST') {
        lastRequestId = msg.id
      }

      // Built-in protocol messages
      switch (msg.type) {
        case 'INIT': {
          if (typeof msg.payload?.token !== 'string' || !msg.payload.token.trim()) return
          // A legacy parent sends no requestId. With a modern parent the
          // same READY id is used for every attempt in this document.
          const confirm = msg.requestId !== undefined
          if (confirm && (!readyId || msg.requestId !== readyId)) return
          const duplicate = confirm && isReady.value
          if (!duplicate) handleInit(msg.payload, event)
          if (confirm) {
            window.parent.postMessage(
              { type: 'INIT_ACK', id: genId(), requestId: readyId },
              parentTarget(),
            )
          }
          options?.onConnected?.()
          if (duplicate) return
          break
        }
        case 'TOKEN_UPDATE':
          handleTokenUpdate((msg.payload as Record<string, unknown>) ?? {})
          break
        case 'DESTROY':
          handleDestroy()
          break
      }

      // User-registered handlers
      const handler = handlers.get(msg.type)
      if (handler) {
        handler(msg.payload, msg)
      }
    } catch (e) {
      console.error('[PluginMessageBridge]', e)
    }
  }

  // ── Lifecycle ───────────────────────────────────────────

  onMounted(() => {
    window.addEventListener('message', handleMessage)
    if (window.parent === window) return
    readyId = genId()
    const announce = () => {
      if (!readyId) return
      window.parent.postMessage(
        { type: 'PLUGIN_READY', id: readyId, payload: { initAck: true } },
        parentTarget(),
      )
    }
    cancelWait = waitForHost(announce, () => {
      initTimedOut.value = true
    })
    announce()
  })

  onBeforeUnmount(() => {
    stopWaiting()
    window.removeEventListener('message', handleMessage)
    if (isReady.value) handleDestroy()
  })

  return {
    isReady,
    initTimedOut,
    token,
    config,
    postMessage,
    postResponse,
    onMessage,
  }
}
