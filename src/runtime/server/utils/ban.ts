import type { H3Event } from 'h3'
import type { ResolvedShieldConfig, LimitConfiguration } from '../../../type'
import type { ShieldStore } from './shieldStore'
import { shieldLogBan } from './shieldLog'
import { setRateLimitHeaders } from './rateLimit'

export const checkBan = async (
  event: H3Event,
  store: ShieldStore,
  banKey: string,
  config: ResolvedShieldConfig,
  requestIP?: string,
  url?: string,
  routeLimit?: LimitConfiguration,
): Promise<boolean | 'banned'> => {
  const bannedUntil = await store.getBan(banKey)
  if (bannedUntil === null) {
    return false
  }

  if (Date.now() < bannedUntil) {
    const limit = routeLimit ?? config.limit
    setRateLimitHeaders(event, limit.max, 0, Math.ceil(bannedUntil / 1000))

    if (config.retryAfterHeader) {
      const retryAfter = Math.ceil((bannedUntil - Date.now()) / 1e3)
      event.node.res.setHeader('Retry-After', retryAfter)
    }
    if (requestIP && url) {
      shieldLogBan(requestIP, url, limit, config.log)
    }
    if (config.delayOnBan) {
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    const retryAfter = Math.ceil((bannedUntil - Date.now()) / 1e3)
    event.node.res.statusCode = 429
    event.node.res.setHeader('Content-Type', 'application/json')
    event.node.res.end(JSON.stringify({ error: config.errorMessage, retryAfter }))
    return 'banned'
  }

  return true // Ban expired
}
