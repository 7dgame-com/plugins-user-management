// The develop plugin manifest and older bookmarks use distinct hosts.
// Never forward an invitation code or let the caller choose the destination.
const trialPlugins = new Set([
  'https://user-manager.d.p.01xr.com',
  'https://user-manager.d.plugins.xrugc.com',
])

export function registrationPageFor(origin: string): string | null {
  return trialPlugins.has(origin) ? 'https://d.dev.xrugc.com/site/register' : null
}
