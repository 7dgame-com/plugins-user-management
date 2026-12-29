// The trial host pairing is documented in BACKEND-SETUP.md. The main site
// checks its live registration flag. Never forward invitation or redirect data.
export function registrationPageFor(origin: string): string | null {
  return origin === 'https://user-manager.d.plugins.xrugc.com'
    ? 'https://d.dev.xrugc.com/site/register'
    : null
}
