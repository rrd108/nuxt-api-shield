import { defineEventHandler, getRequestURL } from 'h3'
import { useRuntimeConfig, useStorage } from 'nitropack/runtime'
import type { ResolvedShieldConfig } from '../../../type'
import { getRouteLimit, findBestMatchingRoute } from '../utils/routes'
import { matchesPattern } from '../utils/patternMatcher'
import createKey from '../utils/createKey'
import { resolveClientIP, warnUnresolvedIP } from '../utils/getClientIP'
import { normalizePath } from '../utils/normalizePath'
import { checkBan } from '../utils/ban'
import { handleRateLimit } from '../utils/rateLimit'
import { createShieldStore, type ShieldStore } from '../utils/shieldStore'

// One store per process, so state it keeps in memory (such as per-key locks)
// is shared by all requests.
let store: ShieldStore | undefined

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig().nuxtApiShield as ResolvedShieldConfig
  const url = getRequestURL(event)
  // Match on the decoded path the router uses, not the raw URL, so encoded
  // variants like /%61pi/login can't skip the shield.
  const pathname = normalizePath(event)

  // Check if this is an API route
  if (!pathname.startsWith('/api/')) {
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

  store ??= createShieldStore(useStorage('shield'))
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

  const banResult = await checkBan(event, store, banKey, config, requestIP, url.toString(), routeLimit)

  if (banResult === 'banned') {
    return
  }

  if (banResult) {
    await store.clearBan(banKey)
  }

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

  await handleRateLimit(
    event,
    store,
    ipKey,
    banKey,
    requestIP,
    url.toString(),
    routeLimit,
    config,
  )
})
