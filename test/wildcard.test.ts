import { describe, it, expect } from 'vitest'
import { matchesPattern, validatePattern } from '../src/runtime/server/utils/patternMatcher'

describe('wildcard pattern matching', () => {
  describe('basic wildcard matching', () => {
    it('should match exact paths without wildcards', () => {
      expect(matchesPattern('/api/users', '/api/users')).toBe(true)
      expect(matchesPattern('/api/users/123', '/api/users/123')).toBe(true)
    })

    it('should not match different exact paths', () => {
      expect(matchesPattern('/api/users', '/api/posts')).toBe(false)
      expect(matchesPattern('/api/users/123', '/api/users/456')).toBe(false)
    })

    it('should match single-level wildcards (*)', () => {
      expect(matchesPattern('/api/*/profile', '/api/users/profile')).toBe(true)
      expect(matchesPattern('/api/*/profile', '/api/admin/profile')).toBe(true)
      expect(matchesPattern('/api/users/*', '/api/users/123')).toBe(true)
      expect(matchesPattern('/api/users/*', '/api/users/settings')).toBe(true)
    })

    it('should not match single-level wildcards incorrectly', () => {
      expect(matchesPattern('/api/*/profile', '/api/users/admin/profile')).toBe(false)
      expect(matchesPattern('/api/users/*', '/api/users/123/details')).toBe(false)
      expect(matchesPattern('/api/*/profile', '/api/profile')).toBe(false)
    })

    it('should match multi-level wildcards (**)', () => {
      expect(matchesPattern('/api/**/details', '/api/users/123/details')).toBe(true)
      expect(matchesPattern('/api/**/details', '/api/admin/reports/details')).toBe(true)
      expect(matchesPattern('/api/**/details', '/api/details')).toBe(true)
      expect(matchesPattern('/**/profile', '/api/users/profile')).toBe(true)
      expect(matchesPattern('/**/profile', '/users/profile')).toBe(true)
    })

    it('should handle mixed wildcards', () => {
      expect(matchesPattern('/api/*/reports/**/summary', '/api/users/reports/monthly/2023/summary')).toBe(true)
      expect(matchesPattern('/api/*/reports/**/summary', '/api/admin/reports/annual/summary')).toBe(true)
    })
  })

  describe('wildcards match whole segments', () => {
    it('matches adjacent single wildcards one segment each', () => {
      expect(matchesPattern('/api/*/*/login', '/api/a/b/login')).toBe(true)
      expect(matchesPattern('/api/*/*/login', '/api/a/login')).toBe(false)
      expect(matchesPattern('/api/*/*/login', '/api/a/b/c/login')).toBe(false)
    })

    it('does not let * match an empty segment', () => {
      expect(matchesPattern('/api/*/profile', '/api//profile')).toBe(false)
      expect(matchesPattern('/api/*/*/status', '/api/orders/status')).toBe(false)
      expect(matchesPattern('/api/files/*/**', '/api/files')).toBe(false)
      expect(matchesPattern('/api/files/*/**', '/api/files/1')).toBe(true)
      expect(matchesPattern('/api/files/*/**', '/api/files/1/2/3')).toBe(true)
    })

    it('matches a trailing /** with no segments', () => {
      expect(matchesPattern('/api/_internal/**', '/api/_internal')).toBe(true)
      expect(matchesPattern('/api/_internal/**', '/api/_internal/a/b')).toBe(true)
      expect(matchesPattern('/api/_internal/**', '/api/_internalx')).toBe(false)
    })

    it('matches a leading **/ against any prefix', () => {
      expect(matchesPattern('**/health', '/api/health')).toBe(true)
      expect(matchesPattern('**/health', '/api/v1/health')).toBe(true)
      expect(matchesPattern('**/health', '/api/healthz')).toBe(false)
    })

    it.each(['\n', '\r', '\u2028', '\u2029'])('lets ** match segments containing %j', (lt) => {
      expect(matchesPattern('/api/reports/**/summary', `/api/reports/2026${lt}/03/summary`)).toBe(true)
      expect(matchesPattern('/api/x/**', `/api/x/a${lt}b`)).toBe(true)
      expect(matchesPattern('**/health', `/api/${lt}/health`)).toBe(true)
      expect(matchesPattern('/api/*/profile', `/api/a${lt}b/profile`)).toBe(true)
    })
  })

  describe('linear time on hostile paths', () => {
    const slashes = '/'.repeat(10_000)
    const cases: Array<[string, string, boolean]> = [
      ['/api/x/**/y', `/api/x${slashes}z`, false],
      ['/api/x/**/y', `/api/x${slashes}\n`, false],
      ['/api/x/**', `/api/y${slashes}z`, false],
      ['/api/x/**', `/api/x${slashes}\n`, true],
      ['**/health', `${slashes}z`, false],
      ['**/health', `${slashes}\n`, false],
    ]

    it.each(cases)('matches %s against 10,000 slashes quickly', (pattern, path, expected) => {
      const start = performance.now()
      const result = matchesPattern(pattern, path)
      const elapsed = performance.now() - start
      expect(result).toBe(expected)
      expect(elapsed).toBeLessThan(50)
    })
  })

  describe('pattern validation', () => {
    it('should validate safe patterns', () => {
      expect(validatePattern('/api/users/*')).toBe(true)
      expect(validatePattern('/api/*/profile')).toBe(true)
      expect(validatePattern('/api/**/details')).toBe(true)
    })

    it('should reject dangerous patterns', () => {
      // Patterns that could match system paths
      expect(validatePattern('/**')).toBe(false)
      expect(validatePattern('/*')).toBe(false)
      expect(validatePattern('/**/*')).toBe(false)

      // Patterns with invalid syntax
      expect(validatePattern('/api/**/*/**')).toBe(false) // Too many wildcards
      expect(validatePattern('/api/****/test')).toBe(false) // Invalid wildcard usage
    })

    it('should reject patterns that could bypass security', () => {
      // Patterns that might match unintended routes
      expect(validatePattern('/api*/users')).toBe(false) // Could match /apisecret/users
      expect(validatePattern('/api*')).toBe(false) // Too broad
    })
  })

  describe('precedence rules', () => {
    it('should prioritize exact matches over wildcard matches', () => {
      // This would be tested at the route matching level
      // Exact match should take precedence over wildcard match
    })
  })
})
