import type { H3Event } from 'h3'
import type { ResolvedShieldConfig, LimitConfiguration } from '../../../type'
import type { ShieldStore } from './shieldStore'
import { shieldLogBan } from './shieldLog'
import { setRateLimitHeaders, type Rejection } from './rateLimit'

/**
 * Look up the IP's Ban. A Rejection means it is still banned (headers are set,
 * the response is not sent yet), true that the Ban has expired, false that
 * there is none.
 */
export const checkBan = async (
  event: H3Event,
  store: ShieldStore,
  banKey: string,
  config: ResolvedShieldConfig,
  requestIP?: string,
  url?: string,
  routeLimit?: LimitConfiguration,
): Promise<boolean | Rejection> => {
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
    return { retryAfter: () => Math.ceil((bannedUntil - Date.now()) / 1e3) }
  }

  return true // Ban expired
}
