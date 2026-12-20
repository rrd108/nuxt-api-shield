import type { H3Event } from 'h3'
import type { ResolvedShieldConfig, LimitConfiguration } from '../../../type'
import type { ShieldStore } from './shieldStore'
import { rejectBanned, type Rejection } from './rateLimit'

/**
 * Look up the IP's Ban. Returns a Rejection (headers set, response not sent
 * yet) while the Ban runs, or undefined when there is none or it has ended. An
 * ended Ban is left for shield:cleanBans or the storage TTL to remove: deleting
 * it here could delete a Ban another request has just written.
 */
export const checkBan = async (
  event: H3Event,
  store: ShieldStore,
  banKey: string,
  config: ResolvedShieldConfig,
  requestIP?: string,
  url?: string,
  routeLimit?: LimitConfiguration,
): Promise<Rejection | undefined> => {
  const bannedUntil = await store.getBan(banKey)
  if (bannedUntil === null || Date.now() >= bannedUntil) {
    return undefined
  }

  return rejectBanned(event, config, bannedUntil, routeLimit ?? config.limit, requestIP, url)
}
