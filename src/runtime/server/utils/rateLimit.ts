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
 * Set the headers for a request from an IP whose Ban runs until `bannedUntil`
 * (ms), and log it. Returns its Rejection.
 */
export const rejectBanned = (
  event: H3Event,
  config: ResolvedShieldConfig,
  bannedUntil: number,
  limit: LimitConfiguration,
  requestIP?: string,
  url?: string,
): Rejection => {
  const retryAfter = () => Math.ceil((bannedUntil - Date.now()) / 1e3)
  setRateLimitHeaders(event, limit.max, 0, Math.ceil(bannedUntil / 1000))

  if (config.retryAfterHeader) {
    event.node.res.setHeader('Retry-After', retryAfter())
  }
  if (requestIP && url) {
    shieldLogBan(requestIP, url, limit, config.log)
  }
  return { retryAfter }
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

  // Another instance banned the IP after this request's Ban check
  if (hit.bannedUntil !== undefined) {
    return rejectBanned(event, config, hit.bannedUntil, routeLimit, requestIP, url)
  }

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

    // A longer Ban another Route rule already set is kept, and is the one to wait for
    const bannedUntil = await store.setBan(banKey, now + routeLimit.ban * 1e3)
    const retryAfter = Math.ceil((bannedUntil - now) / 1e3)

    shieldLogBan(requestIP, url, routeLimit, config.log)

    if (config.retryAfterHeader) {
      event.node.res.setHeader('Retry-After', retryAfter)
    }

    return { retryAfter: () => retryAfter }
  }

  setRateLimitHeaders(event, routeLimit.max, routeLimit.max - hit.count, reset)
}
