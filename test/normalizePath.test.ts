import { describe, it, expect } from 'vitest'
import { stripTrailingSlashes } from '../src/runtime/server/utils/normalizePath'

describe('stripTrailingSlashes', () => {
  it('removes every trailing slash and keeps the root', () => {
    expect(stripTrailingSlashes('/api/login')).toBe('/api/login')
    expect(stripTrailingSlashes('/api/login///')).toBe('/api/login')
    expect(stripTrailingSlashes('/api//login')).toBe('/api//login')
    expect(stripTrailingSlashes('///')).toBe('/')
    expect(stripTrailingSlashes('')).toBe('/')
  })

  it('handles a 16 KB run of slashes followed by another character quickly', () => {
    const path = `${'/'.repeat(16 * 1024)}x`
    const start = performance.now()
    const result = stripTrailingSlashes(path)
    const elapsed = performance.now() - start
    expect(result).toBe(path)
    expect(elapsed).toBeLessThan(50)
  })
})
