import { onBeforeUnmount, ref } from 'vue'

// Vite records a stylesheet as seen before its request finishes. Retrying the
// route alone can therefore render an unstyled page. Keep the original link,
// its cascade position, CSP/SRI attributes and the pending import's listeners.
function isBuildStyle(link: HTMLLinkElement) {
  if (link.rel !== 'stylesheet' || link.disabled || !link.href) return false
  return (
    link.href.startsWith(location.origin + '/assets/') &&
    /^\/assets\/[\w.-]+-[\w-]{8}\.css$/.test(new URL(link.href).pathname)
  )
}

export function useStyleRecovery() {
  const stylesFailed = ref(false)
  const failed = new Set<HTMLLinkElement>()
  const inFlight = new WeakSet<HTMLLinkElement>()
  const tried = new WeakSet<HTMLLinkElement>()
  const pending = new Set<number>()
  const initial = Array.from(
    document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
  ).filter(isBuildStyle)

  function request(link: HTMLLinkElement, href: string) {
    if (!link.isConnected || !isBuildStyle(link) || link.getAttribute('href') !== href) return
    inFlight.add(link)
    link.removeAttribute('href')
    link.setAttribute('href', href)
  }

  function retry(link: HTMLLinkElement) {
    if (tried.has(link)) return false
    tried.add(link)
    const href = link.getAttribute('href')!
    const timer = window.setTimeout(() => {
      pending.delete(timer)
      request(link, href)
    }, 350)
    pending.add(timer)
    return true
  }

  function onError(event: Event) {
    const link = event.target
    if (!(link instanceof HTMLLinkElement) || !isBuildStyle(link)) return
    // Keep the import waiting for this same link's load event. An exhausted
    // download exposes an explicit retry without re-running the router.
    event.stopPropagation()
    inFlight.delete(link)
    if (!retry(link)) {
      failed.add(link)
      stylesFailed.value = true
      if (initial.includes(link)) document.documentElement.toggleAttribute('data-missing-style', true)
    }
  }

  function onLoad(event: Event) {
    const link = event.target
    if (!(link instanceof HTMLLinkElement)) return
    inFlight.delete(link)
    if (failed.delete(link)) {
      stylesFailed.value = failed.size > 0
      if (!initial.some((item) => failed.has(item)))
        document.documentElement.removeAttribute('data-missing-style')
    }
  }

  function retryStyles() {
    for (const link of failed) {
      if (!inFlight.has(link)) request(link, link.getAttribute('href')!)
    }
  }

  function checkEntry() {
    // The HTML entry stylesheet may fail before the module script executes.
    // Some browsers still expose an empty sheet for a failed response.
    for (const link of initial) {
      if (!link.isConnected || !isBuildStyle(link)) continue
      try {
        if (!link.sheet?.cssRules.length) retry(link)
      } catch {
        // An opaque cross-origin redirect isn't a retriable build asset.
      }
    }
  }

  window.addEventListener('error', onError, true)
  // Resource load events reach document in capture, never window.
  document.addEventListener('load', onLoad, true)
  if (document.readyState === 'complete') checkEntry()
  else window.addEventListener('load', checkEntry, { once: true })
  onBeforeUnmount(() => {
    window.removeEventListener('load', checkEntry)
    document.removeEventListener('load', onLoad, true)
    window.removeEventListener('error', onError, true)
    for (const timer of pending) window.clearTimeout(timer)
    pending.clear()
    failed.clear()
    document.documentElement.removeAttribute('data-missing-style')
  })
  return { stylesFailed, retryStyles }
}
