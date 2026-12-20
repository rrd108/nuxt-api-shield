import type { H3Event } from 'h3'
import type { ResolvedShieldConfig, LimitConfiguration } from '../../../type'
import type { ShieldStore } from './shieldStore'
import { checkBan } from './ban'
import { handleRateLimit, type Rejection } from './rateLimit'

export type GuardedRequest = {
  /** The counter key for this IP and Route rule. */
  ipKey: string
  /** The Ban key for this IP. */
  banKey: string
  requestIP: string
  url: string
  routeLimit: LimitConfiguration
}

/**
 * Check the IP's Ban, count the request and write a Ban when it goes over the
 * limit. Returns a Rejection (headers set, response not sent yet) when the
 * request must get a 429.
 */
export const guardRequest = (
  event: H3Event,
  store: ShieldStore,
  request: GuardedRequest,
  config: ResolvedShieldConfig,
): Promise<Rejection | undefined> => {
  const { ipKey, banKey, requestIP, url, routeLimit } = request

  // From the Ban check to the Ban write, requests for one counter go one at a
  // time. Otherwise parallel requests all read the same count, or all pass the
  // Ban check before the request that goes over the limit writes the Ban.
  return store.withLock(ipKey, async () => {
    const banResult = await checkBan(event, store, banKey, config, requestIP, url, routeLimit)

    if (typeof banResult === 'object') {
      return banResult
    }

    if (banResult) {
      await store.clearBan(banKey)
    }

    return handleRateLimit(event, store, ipKey, banKey, requestIP, url, routeLimit, config)
  })
}
