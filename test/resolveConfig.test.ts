import { describe, it, expect } from 'vitest'
import { resolveShieldConfig, SHIELD_DEFAULTS } from '../src/resolveConfig'
import { findBestMatchingRoute } from '../src/runtime/server/utils/routes'

describe('resolveShieldConfig', () => {
  it('returns the defaults when no source sets anything', () => {
    const { config, warnings } = resolveShieldConfig({})
    expect(config).toEqual(SHIELD_DEFAULTS)
    expect(warnings).toEqual([])
  })

  it('ranks sources runtimeConfig > inline > file > defaults', () => {
    const { config } = resolveShieldConfig({
      runtimeConfig: { limit: { max: 1 } },
      inline: { limit: { max: 2, duration: 20 } },
      file: { limit: { max: 3, duration: 30, ban: 300 }, errorMessage: 'from file' },
    })
    expect(config.limit).toEqual({ max: 1, duration: 20, ban: 300 })
    expect(config.errorMessage).toBe('from file')
    expect(config.delayOnBan).toBe(SHIELD_DEFAULTS.delayOnBan)
  })

  it('deep-merges nested objects across sources', () => {
    const { config } = resolveShieldConfig({
      inline: { security: { trustXForwardedFor: true } },
      file: { security: { trustedProxyHops: 2 }, log: { path: 'logs' } },
    })
    expect(config.security).toEqual({ trustXForwardedFor: true, trustedProxyHops: 2 })
    expect(config.log).toEqual({ path: 'logs', attempts: 0, fail2ban: false })
  })

  it('takes arrays whole from the highest source instead of concatenating', () => {
    const { config } = resolveShieldConfig({
      inline: { routes: ['/api/inline'], skipRoutes: ['/api/health'] },
      file: { routes: ['/api/file-a', '/api/file-b'], skipRoutes: ['/api/file-skip'] },
    })
    expect(config.routes.map(route => route.path)).toEqual(['/api/inline'])
    expect(config.skipRoutes).toEqual(['/api/health'])
  })

  it('uses a lower source\'s array when higher sources do not set it', () => {
    const { config } = resolveShieldConfig({
      inline: { limit: { max: 5 } },
      file: { routes: ['/api/login'] },
    })
    expect(config.routes.map(route => route.path)).toEqual(['/api/login'])
  })

  it('normalizes routes and merges the global limit into each one', () => {
    const { config } = resolveShieldConfig({
      inline: {
        limit: { max: 10, duration: 60, ban: 30 },
        routes: [
          '/api/plain',
          { path: '/api/custom', max: 2 },
          { path: '/api/users/*/profile', pattern: true, ban: 5 },
        ],
      },
    })
    expect(config.routes).toEqual([
      { path: '/api/plain', pattern: false, max: 10, duration: 60, ban: 30 },
      { path: '/api/custom', pattern: false, max: 2, duration: 60, ban: 30 },
      { path: '/api/users/*/profile', pattern: true, max: 10, duration: 60, ban: 5 },
    ])
  })

  it('strips trailing slashes from routes and skipRoutes, as request paths have none', () => {
    const { config } = resolveShieldConfig({
      inline: {
        routes: ['/api/v2/', { path: '/api/login//', max: 2 }, { path: '/api/users/*/', pattern: true }],
        skipRoutes: ['/api/health/', '/api/_internal/**/'],
      },
    })
    expect(config.routes.map(route => route.path)).toEqual(['/api/v2', '/api/login', '/api/users/*'])
    expect(config.skipRoutes).toEqual(['/api/health', '/api/_internal/**'])

    expect(findBestMatchingRoute('/api/v2/users', config)?.path).toBe('/api/v2')
    expect(findBestMatchingRoute('/api/login', config)?.max).toBe(2)
  })

  it('throws on an invalid wildcard route, naming the route and the rule', () => {
    expect(() => resolveShieldConfig({
      inline: { routes: [{ path: '/**', pattern: true }] },
    })).toThrowError(/"\/\*\*".*too broad/)
  })

  it('rejects a "*" that is only part of a segment, in routes and skipRoutes', () => {
    expect(() => resolveShieldConfig({
      inline: { routes: [{ path: '/api/v*/login', pattern: true }] },
    })).toThrowError(/"\/api\/v\*\/login".*inside a path segment/)
    expect(() => resolveShieldConfig({
      inline: { skipRoutes: ['/api/v*/login'] },
    })).toThrowError(/skip route "\/api\/v\*\/login".*inside a path segment/)
  })

  it('validates wildcard skipRoutes like wildcard routes', () => {
    expect(() => resolveShieldConfig({ inline: { skipRoutes: ['/**'] } })).toThrowError(/too broad/)
    expect(() => resolveShieldConfig({ inline: { skipRoutes: ['**/health'] } })).toThrowError(/start with "\/"/)
    expect(() => resolveShieldConfig({
      inline: { skipRoutes: ['/api/health', '/api/_internal/**', '/api/*/status'] },
    })).not.toThrow()
  })

  it('rejects a "/" Route rule, which would protect nothing, and names /api as the catch-all', () => {
    for (const route of ['/', '//', '', { path: '/' }, { path: '/', max: 5 }]) {
      expect(() => resolveShieldConfig({ inline: { routes: [route] } }))
        .toThrowError(/Invalid route "[^"]*": it would match nothing\. To protect every API route, use "\/api"/)
    }
  })

  it('keeps an /api Route rule, which matches /api itself and everything below it', () => {
    const { config } = resolveShieldConfig({ inline: { routes: ['/api'] } })
    expect(findBestMatchingRoute('/api', config)?.path).toBe('/api')
    expect(findBestMatchingRoute('/api/login', config)?.path).toBe('/api')
    expect(findBestMatchingRoute('/apiv2', config)).toBeNull()
  })

  it('caps global-mode path counters at 50 per IP by default', () => {
    expect(resolveShieldConfig({}).config.maxPathCounters).toBe(50)
    expect(resolveShieldConfig({ inline: { maxPathCounters: 0 } }).config.maxPathCounters).toBe(0)
  })

  it('rejects a maxPathCounters that is negative or not a whole number', () => {
    for (const maxPathCounters of [-1, 2.5, Number.NaN]) {
      expect(() => resolveShieldConfig({ inline: { maxPathCounters } }))
        .toThrowError(/Invalid maxPathCounters/)
    }
  })

  it('does not validate string routes as patterns', () => {
    expect(() => resolveShieldConfig({ inline: { routes: ['/api'] } })).not.toThrow()
  })

  it('warns when options are split between inline and the Shield config file', () => {
    const { warnings } = resolveShieldConfig({
      inline: { delayOnBan: false },
      file: { limit: { max: 3 } },
    })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/both inline/)
  })

  it('does not warn for an empty inline object', () => {
    const { warnings } = resolveShieldConfig({ inline: {}, file: { limit: { max: 3 } } })
    expect(warnings).toEqual([])
  })

  it('does not share nested objects with the defaults', () => {
    const { config } = resolveShieldConfig({})
    config.limit.max = 999
    expect(SHIELD_DEFAULTS.limit.max).toBe(12)
  })
})
