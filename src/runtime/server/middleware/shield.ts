import { defineEventHandler, getRequestURL } from 'h3'
import { useRuntimeConfig, useStorage } from 'nitropack/runtime'
import type { ResolvedShieldConfig } from '../../../type'
import { getRouteLimit, findBestMatchingRoute } from '../utils/routes'
import { matchesPattern } from '../utils/patternMatcher'
import createKey from '../utils/createKey'
import { resolveClientIP, warnUnresolvedIP } from '../utils/getClientIP'
import { normalizePath } from '../utils/normalizePath'
import { sendRejection } from '../utils/rateLimit'
import { guardRequest } from '../utils/guardRequest'
import { createShieldStore, type ShieldStore } from '../utils/shieldStore'
import { createRedisResolver } from '../utils/redisCounter'

// One store per process, so state it keeps in memory (such as per-key locks)
// is shared by all requests.
let store: ShieldStore | undefined

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig().nuxtApiShield as ResolvedShieldConfig
  const url = getRequestURL(event)
  // Match on the decoded path the router uses, not the raw URL, so encoded
  // variants like /%61pi/login can't skip the shield.
  const pathname = normalizePath(event)

  // Only API routes: /api itself (normalizePath has turned /api/ into /api)
  // and everything below it, but not /apiv2
  if (pathname !== '/api' && !pathname.startsWith('/api/')) {
    return
  }

  // Check if this route should be skipped
  for (const route of config.skipRoutes) {
    if (matchesPattern(route, pathname)) {
      return
    }
  }

  // Find the best matching route configuration
  const matchingRoute = findBestMatchingRoute(pathname, config)

  if (!matchingRoute) {
    return
  }

  store ??= createShieldStore(useStorage('shield'), { redis: createRedisResolver(useStorage(), 'shield') })
  const resolved = resolveClientIP(event, config.security)

  // Without a client IP every such request would share one counter and one
  // Ban (the placeholder's, or the proxy's). Let it through instead; this also
  // ignores Bans older versions stored for the placeholder.
  if (resolved.ip === undefined) {
    warnUnresolvedIP(resolved.reason)
    return
  }
  const requestIP = resolved.ip

  // Rate limit config for this route
  const routeLimit = getRouteLimit(matchingRoute)

  // Ban check
  const banKey = createKey({
    ipAddress: requestIP,
    prefix: 'ban',
    storageKeyPrefix: config.storageKeyPrefix,
  })

  // For wildcard patterns, hash the pattern instead of the path so all matching paths share the same counter
  const storagePath = matchingRoute.pattern
    ? matchingRoute.path
    : pathname

  const ipKey = createKey({
    ipAddress: requestIP,
    path: storagePath,
    route: matchingRoute.path,
    storageKeyPrefix: config.storageKeyPrefix,
  })

  const rejection = await guardRequest(event, store, {
    ipKey,
    banKey,
    requestIP,
    url: url.toString(),
    routeLimit,
  }, config)

  if (rejection) {
    await sendRejection(event, config, rejection)
  }
})
