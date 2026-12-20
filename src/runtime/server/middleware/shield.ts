import { defineEventHandler, getRequestURL } from 'h3'
import { useRuntimeConfig, useStorage } from 'nitropack/runtime'
import type { ResolvedShieldConfig } from '../../../type'
import { getRouteLimit, findBestMatchingRoute } from '../utils/routes'
import { matchesPattern } from '../utils/patternMatcher'
import createKey from '../utils/createKey'
import { resolveClientIP, warnUnresolvedIP } from '../utils/getClientIP'
import { normalizePath } from '../utils/normalizePath'
import { checkBan } from '../utils/ban'
import { handleRateLimit, sendRejection } from '../utils/rateLimit'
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

  // From the Ban check to the Ban write, requests for one counter go one at a
  // time. Otherwise parallel requests all read the same count, or all pass the
  // Ban check before the request that goes over the limit writes the Ban.
  // A const, so TypeScript keeps it narrowed to a store inside the callback
  const shieldStore = store
  const rejection = await shieldStore.withLock(ipKey, async () => {
    const banResult = await checkBan(event, shieldStore, banKey, config, requestIP, url.toString(), routeLimit)

    if (typeof banResult === 'object') {
      return banResult
    }

    if (banResult) {
      await shieldStore.clearBan(banKey)
    }

    return handleRateLimit(
      event,
      shieldStore,
      ipKey,
      banKey,
      requestIP,
      url.toString(),
      routeLimit,
      config,
    )
  })

  if (rejection) {
    await sendRejection(event, config, rejection)
  }
})
