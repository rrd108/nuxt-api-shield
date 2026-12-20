import type { H3Event } from 'h3'
import type { ResolvedShieldConfig, LimitConfiguration } from '../../../type'
import type { ShieldStore } from './shieldStore'
import shieldLog, { shieldLogBan } from './shieldLog'

/** A request the shield turns away with a 429. */
export type Rejection = {
  /** Seconds until the Ban ends, read when the response is sent. */
  retryAfter: () => number
}

/**
 * Send the 429 for a Rejection. Called after the counter's lock is released,
 * so the `delayOnBan` wait does not hold up the next request for the counter.
 */
export const sendRejection = async (
  event: H3Event,
  config: ResolvedShieldConfig,
  rejection: Rejection,
) => {
  if (config.delayOnBan) {
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
  event.node.res.statusCode = 429
  event.node.res.setHeader('Content-Type', 'application/json')
  event.node.res.end(JSON.stringify({ error: config.errorMessage, retryAfter: rejection.retryAfter() }))
}

export const setRateLimitHeaders = (
  event: H3Event,
  limit: number,
  remaining: number,
  reset: number,
) => {
  event.node.res.setHeader('X-RateLimit-Limit', limit)
  event.node.res.setHeader('X-RateLimit-Remaining', Math.max(0, remaining))
  event.node.res.setHeader('X-RateLimit-Reset', reset)
}

/**
 * Count the request. Returns a Rejection (headers set, response not sent yet)
 * when it goes over the limit and the IP is banned.
 */
export const handleRateLimit = async (
  event: H3Event,
  store: ShieldStore,
  ipKey: string,
  banKey: string,
  requestIP: string,
  url: string,
  routeLimit: LimitConfiguration,
  config: ResolvedShieldConfig,
): Promise<Rejection | undefined> => {
  const now = Date.now()
  const hit = await store.hitCounter(ipKey, routeLimit, now)

  // First request of a new duration window
  if (hit.newWindow) {
    const reset = Math.ceil((now + routeLimit.duration * 1000) / 1000)
    setRateLimitHeaders(event, routeLimit.max, routeLimit.max - 1, reset)
    return
  }

  shieldLog({ count: hit.count, time: hit.time }, requestIP, url, config.log)

  const windowEnd = hit.time + routeLimit.duration * 1000
  const reset = Math.ceil(windowEnd / 1000)

  // The count went over the limit: Ban the IP
  if (hit.exceeded) {
    setRateLimitHeaders(event, routeLimit.max, 0, reset)

    await store.setBan(banKey, now + routeLimit.ban * 1e3)

    shieldLogBan(requestIP, url, routeLimit, config.log)

    if (config.retryAfterHeader) {
      event.node.res.setHeader('Retry-After', routeLimit.ban)
    }

    return { retryAfter: () => routeLimit.ban }
  }

  setRateLimitHeaders(event, routeLimit.max, routeLimit.max - hit.count, reset)
}
