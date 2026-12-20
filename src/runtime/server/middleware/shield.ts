import { defineEventHandler, getRequestURL } from 'h3'
import { useRuntimeConfig, useStorage } from 'nitropack/runtime'
import type { ResolvedShieldConfig } from '../../../type'
import { getRouteLimit, findBestMatchingRoute } from '../utils/routes'
import { matchesPattern } from '../utils/patternMatcher'
import createKey from '../utils/createKey'
import { getClientIP, warnUnresolvedIP } from '../utils/getClientIP'
import { UNKNOWN_IP } from '../utils/constants'
import { normalizePath } from '../utils/normalizePath'
import { checkBan } from '../utils/ban'
import { handleRateLimit } from '../utils/rateLimit'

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

  const shieldStorage = useStorage('shield')
  const requestIP = getClientIP(event, config.security)

  // Without a client IP every such request would share one counter and one
  // Ban. Let it through instead; this also ignores Bans older versions stored
  // for the placeholder.
  if (requestIP === UNKNOWN_IP) {
    warnUnresolvedIP()
    return
  }

  // Rate limit config for this route
  const routeLimit = getRouteLimit(matchingRoute)

  // Ban check
  const banKey = createKey({
    ipAddress: requestIP,
    prefix: 'ban',
    storageKeyPrefix: config.storageKeyPrefix,
  })

  const banResult = await checkBan(event, shieldStorage, banKey, config, requestIP, url.toString(), routeLimit)

  if (banResult === 'banned') {
    return
  }

  if (banResult) {
    await shieldStorage.removeItem(banKey)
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
    shieldStorage,
    ipKey,
    banKey,
    requestIP,
    url.toString(),
    routeLimit,
    config,
  )
})
