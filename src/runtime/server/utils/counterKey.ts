import type { ResolvedRouteRule, ResolvedShieldConfig } from '../../../type'
import type { ShieldStore } from './shieldStore'
import createKey, { counterId, createPathRegistryKey, OVERFLOW_PATH } from './createKey'

/**
 * The counter key for a request from `requestIP` to `pathname`, matched to
 * `matchingRoute`.
 *
 * - A configured Route rule (prefix, exact or wildcard) has one counter per
 *   IP for every path it matches, so changing the path does not reset it.
 * - In global mode (no `routes`) each path has its own counter, so users
 *   behind one IP (an office, a carrier NAT) calling different endpoints do
 *   not add up. An IP gets at most `maxPathCounters` of those per
 *   `limit.duration`; every further path shares one overflow counter, so
 *   rotating random paths neither escapes the limit nor grows storage.
 */
export const resolveCounterKey = async (
  store: ShieldStore,
  config: ResolvedShieldConfig,
  pathname: string,
  matchingRoute: ResolvedRouteRule,
  requestIP: string,
): Promise<string> => {
  const route = matchingRoute.path
  const key = (path: string) => createKey({
    ipAddress: requestIP,
    path,
    route,
    storageKeyPrefix: config.storageKeyPrefix,
  })

  if (config.routes.length > 0) {
    return key(route)
  }

  if (config.maxPathCounters > 0) {
    const registered = await store.claimPathSlot(
      createPathRegistryKey(requestIP, config.storageKeyPrefix),
      counterId(route, pathname),
      config.maxPathCounters,
      config.limit.duration,
    )
    if (registered) {
      return key(pathname)
    }
  }

  return key(OVERFLOW_PATH)
}
