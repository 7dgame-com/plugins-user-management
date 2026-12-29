// A referrer can be absent under a strict referrer policy. In that case bind
// replies to the origin of the first valid INIT from the actual parent window.
function readReferrerOrigin() {
  if (!document.referrer || window.parent === window) return null
  try {
    return new URL(document.referrer).origin
  } catch {
    return null
  }
}

let hostOrigin = readReferrerOrigin()

export function isParentMessage(event: MessageEvent): boolean {
  return (
    window.parent !== window &&
    event.source === window.parent &&
    /^https?:\/\//.test(event.origin) &&
    (!hostOrigin || event.origin === hostOrigin)
  )
}

export function bindParentOrigin(event: MessageEvent) {
  if (isParentMessage(event)) hostOrigin = event.origin
}

export function parentTarget() {
  return hostOrigin ?? '*'
}
