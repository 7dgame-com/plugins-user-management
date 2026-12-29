import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('early INIT handler', () => {
  it('initializes the theme without intercepting or persisting credentials before mount', () => {
    const source = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')
    expect(source).toContain('data-theme')
    expect(source).not.toContain('localStorage')
    expect(source).not.toContain('__EARLY_INIT_PAYLOAD__')
    expect(source).not.toContain("addEventListener('message'")
    expect(source).not.toContain('PLUGIN_READY')
  })
})
