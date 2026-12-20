import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStorage, type Storage } from 'unstorage'
import type { H3Event } from 'h3'
import type { ResolvedShieldConfig } from '../src/type'
import { createShieldStore, type ShieldStore } from '../src/runtime/server/utils/shieldStore'
import { guardRequest } from '../src/runtime/server/utils/guardRequest'
import createKey from '../src/runtime/server/utils/createKey'

const fakeEvent = () => ({
  node: { res: { statusCode: 200, setHeader() {}, end() {} } },
}) as unknown as H3Event

const config = {
  limit: { max: 1, duration: 60, ban: 3600 },
  delayOnBan: false,
  errorMessage: 'Too Many Requests',
  retryAfterHeader: false,
  log: { path: '', attempts: 0, fail2ban: false },
  routes: [],
  skipRoutes: [],
  ipTTL: 0,
  maxPathCounters: 50,
  storageKeyPrefix: '',
  security: { trustXForwardedFor: false, trustedProxyHops: 1 },
} satisfies ResolvedShieldConfig

const ip = '203.0.113.7'
const banKey = createKey({ ipAddress: ip, prefix: 'ban' })

/** A request to a Route rule with its own Ban length. */
const requestTo = (route: string, ban: number) => ({
  ipKey: createKey({ ipAddress: ip, path: route, route }),
  banKey,
  requestIP: ip,
  url: `http://localhost${route}`,
  routeLimit: { max: 1, duration: 60, ban },
})

describe('guardRequest Bans', () => {
  let storage: Storage
  let store: ShieldStore

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000_000)
    storage = createStorage()
    store = createShieldStore(storage)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps the longer Ban when two Route rules with different Ban lengths go over the limit at once', async () => {
    const login = requestTo('/api/login', 3600)
    const search = requestTo('/api/search', 600)
    // Use up both limits (max: 1)
    await guardRequest(fakeEvent(), store, login, config)
    await guardRequest(fakeEvent(), store, search, config)

    const results = await Promise.all([
      guardRequest(fakeEvent(), store, login, config),
      guardRequest(fakeEvent(), store, search, config),
    ])

    expect(await store.getBan(banKey)).toBe(1_000_000 + 3_600_000)
    // Both 429s tell the client when the Ban that is kept ends
    expect(results.map(result => result?.retryAfter())).toEqual([3600, 3600])
  })

  it('ignores an expired Ban without deleting it', async () => {
    await storage.setItem(banKey, 999_000)
    const login = requestTo('/api/login', 3600)

    expect(await guardRequest(fakeEvent(), store, login, config)).toBeUndefined()
    // Removing it is left to shield:cleanBans or the storage TTL, so the
    // request never deletes a Ban another request has just written
    expect(await storage.getItem(banKey)).toBe(999_000)
  })
})
