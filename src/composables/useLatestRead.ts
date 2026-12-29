import { getCurrentScope, onScopeDispose, ref } from 'vue'

// A page may be refreshed, replaced or unmounted before its request settles.
// Keep the previous data visible while retrying. Only the latest read commits.
export function useLatestRead() {
  const pending = ref(false)
  const failed = ref(false)
  const loaded = ref(false)
  let current: AbortController | undefined
  let disposed = false

  function cancel() {
    current?.abort()
    current = undefined
    pending.value = false
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true
      cancel()
    })
  }

  async function run<T>(read: (signal: AbortSignal) => Promise<T>, commit: (value: T) => void) {
    if (disposed) return
    current?.abort()
    const request = new AbortController()
    current = request
    pending.value = true
    try {
      const response = await read(request.signal)
      if (current !== request) return
      commit(response)
      loaded.value = true
      failed.value = false
    } catch {
      if (current === request) failed.value = true
    } finally {
      if (current === request) {
        current = undefined
        pending.value = false
      }
    }
  }

  return { run, cancel, pending, failed, loaded }
}
