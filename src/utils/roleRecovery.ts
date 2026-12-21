// Store no submitted profile, password, email or token. Reload only offers
// a manual retry after checking both the current actor and the target roles.
export interface PendingRole {
  role: string
  roleOnly?: boolean
  expectedRoles: string[]
  correlationId: string
  createdAt: number
}

export function globalRoles(roles: string[]): string[] {
  return [...new Set(roles.filter(role => ['root', 'admin', 'manager', 'user'].includes(role)))].sort()
}

export function readPendingRole(key: string): PendingRole | null {
  if (!key) return null
  try {
    const item = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (
      !item || !['user', 'manager', 'admin'].includes(item.role) ||
      !Array.isArray(item.expectedRoles) ||
      item.expectedRoles.some((role: unknown) => !['user', 'manager', 'admin'].includes(String(role))) ||
      typeof item.correlationId !== 'string' || !/^[a-f0-9-]{36}$/i.test(item.correlationId) ||
      !Number.isSafeInteger(item.createdAt) || item.createdAt > Date.now() ||
      Date.now() - item.createdAt > 30 * 60 * 1000
    ) {
      sessionStorage.removeItem(key)
      return null
    }
    return item
  } catch {
    return null
  }
}

export function savePendingRole(key: string, item: PendingRole | null) {
  if (!key) return
  try {
    if (item) sessionStorage.setItem(key, JSON.stringify(item))
    else sessionStorage.removeItem(key)
  } catch {
    // Third-party frames may deny storage. The current editor still retains the operation.
  }
}
