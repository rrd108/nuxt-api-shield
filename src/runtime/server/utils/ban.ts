import type { H3Event } from 'h3'
import type { ResolvedShieldConfig, LimitConfiguration } from '../../../type'
import type { ShieldStore } from './shieldStore'
import { rejectBanned, type Rejection } from './rateLimit'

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
    return rejectBanned(event, config, bannedUntil, routeLimit ?? config.limit, requestIP, url)
  }

  return true // Ban expired
}
