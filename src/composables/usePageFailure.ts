import { computed, onBeforeUnmount, ref } from 'vue'
import { useStyleRecovery } from '../utils/styleRecovery'
import { useRouter, type RouteLocationNormalized } from 'vue-router'

// Keep the existing view on later navigation failures. On the first page a
// failed module preload and its import can arrive only milliseconds apart.
const assetFailure =
  /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed/i

export function usePageFailure() {
  const router = useRouter()
  const { stylesFailed, retryStyles } = useStyleRecovery()
  const failedRoute = ref('')
  let latest: RouteLocationNormalized | undefined
  let attempted = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const stopStart = router.beforeEach((to) => {
    clearTimeout(timer)
    latest = to
  })
  const stopError = router.onError((error, to) => {
    // Compare the actual navigation. A later A → B → A can have the same URL.
    if (latest && latest !== to) return
    if (
      !attempted &&
      !router.currentRoute.value.matched.length &&
      error instanceof Error &&
      assetFailure.test(error.message)
    ) {
      attempted = true
      latest = to
      timer = setTimeout(() => {
        if (latest === to) replace(to.fullPath)
      }, 400)
      return
    }
    failedRoute.value = to.fullPath
  })
  const stopFinish = router.afterEach((to, _from, failure) => {
    if (!failure) {
      clearTimeout(timer)
      latest = to
      failedRoute.value = ''
    }
  })
  onBeforeUnmount(() => {
    clearTimeout(timer)
    stopStart()
    stopError()
    stopFinish()
  })

  function replace(destination: string) {
    // onError owns failures, including those from the recovery navigation.
    void router.replace(destination).catch(() => undefined)
  }

  function retryPage() {
    if (stylesFailed.value) return retryStyles()
    const destination = failedRoute.value
    if (!destination) return
    failedRoute.value = ''
    replace(destination)
  }

  return {
    failedRoute: computed(
      () => failedRoute.value || (stylesFailed.value ? router.currentRoute.value.fullPath : ''),
    ),
    retryPage,
  }
}
