import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createStorage, defineDriver, joinKeys, prefixStorage, type Storage } from 'unstorage'
import redisDriver from 'unstorage/drivers/redis'
import type Redis from 'ioredis'
import RedisMock from 'ioredis-mock'
import type { H3Event } from 'h3'
import type { ResolvedShieldConfig } from '../src/type'
import { createShieldStore, type ShieldStore } from '../src/runtime/server/utils/shieldStore'
import { createRedisResolver } from '../src/runtime/server/utils/redisCounter'
import { guardRequest } from '../src/runtime/server/utils/guardRequest'
import createKey, { createPathRegistryKey } from '../src/runtime/server/utils/createKey'

/**
 * Runs against a real Redis when REDIS_URL is set (CI does), otherwise
 * against ioredis-mock, which runs the Lua script too.
 */
const REDIS_URL = process.env.REDIS_URL

/**
 * Stands in for unstorage's redis driver, which always creates its own ioredis
 * client: same name, options, key mapping and getInstance, on a mock client.
 */
const mockRedisDriver = defineDriver((opts: { base: string, client: Redis }) => {
  const base = opts.base.replace(/:$/, '')
  const p = (key: string) => joinKeys(base, key)
  return {
    name: 'redis',
    options: opts,
    getInstance: () => opts.client,
    async hasItem(key) {
      return Boolean(await opts.client.exists(p(key)))
    },
    async getItem(key) {
      return await opts.client.get(p(key))
    },
    async setItem(key, value, tOptions) {
      // As unstorage's redis driver does with the `ttl` option
      if (tOptions?.ttl) {
        await opts.client.set(p(key), value, 'EX', tOptions.ttl)
      }
      else {
        await opts.client.set(p(key), value)
      }
    },
    async removeItem(key) {
      await opts.client.unlink(p(key))
    },
    async getKeys() {
      return []
    },
  }
})

/** The storage of one app instance, with `shield` mounted on the shared Redis. */
const createInstanceStorage = (base: string): Storage => {
  const root = createStorage()
  root.mount('shield', REDIS_URL
    ? redisDriver({ url: REDIS_URL, base })
    : mockRedisDriver({ base, client: new RedisMock() as unknown as Redis }))
  return root
}

/** A ShieldStore wired the way the middleware wires it. */
const createInstanceStore = (root: Storage): ShieldStore =>
  createShieldStore(prefixStorage(root, 'shield'), { redis: createRedisResolver(root, 'shield') })

const fakeEvent = () => ({
  node: { res: { statusCode: 200, setHeader() {}, end() {} } },
}) as unknown as H3Event

const config = {
  limit: { max: 5, duration: 60, ban: 300 },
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

const request = {
  ipKey: createKey({ ipAddress: '203.0.113.7', path: '/api/login', route: '/api' }),
  banKey: createKey({ ipAddress: '203.0.113.7', prefix: 'ban' }),
  requestIP: '203.0.113.7',
  url: 'http://localhost/api/login',
  routeLimit: config.limit,
}

describe('shield store on Redis', () => {
  let roots: Storage[] = []
  let base: string

  beforeEach(() => {
    // A fresh key space per test, so runs never see each other's counters
    base = `shield-test-${Math.random().toString(36).slice(2)}`
  })

  afterEach(async () => {
    const client = roots[0]?.getMount('shield').driver.getInstance?.() as Redis | undefined
    if (client) {
      const keys = await client.keys(`${base}:*`)
      if (keys.length) {
        await client.del(...keys)
      }
    }
    await Promise.all(roots.map(root => root.dispose()))
    roots = []
  })

  const instance = () => {
    const root = createInstanceStorage(base)
    roots.push(root)
    return createInstanceStore(root)
  }

  it('keeps the counter as the { count, time } unstorage reads, under the key it writes', async () => {
    const root = createInstanceStorage(base)
    roots.push(root)
    const store = createInstanceStore(root)
    const shield = prefixStorage(root, 'shield')
    // A prefix unstorage has to normalize, so a wrong key mapping shows
    const key = createKey({ ipAddress: '2001:db8::1', path: '/api/login', route: '/api', storageKeyPrefix: 'app//one/' })
    // A real 13-digit time: the script sets expiries on the Redis clock
    const now = Date.now()
    const limit = { max: 2, duration: 60, ban: 300 }

    expect(await store.hitCounter(key, limit, now))
      .toEqual({ count: 1, time: now, newWindow: true, exceeded: false })
    expect(await store.hitCounter(key, limit, now + 1000))
      .toEqual({ count: 2, time: now, newWindow: false, exceeded: false })
    expect(await shield.getItem(key)).toEqual({ count: 2, time: now })

    // A counter the plain store wrote is picked up where it left off
    await shield.setItem(key, { count: 1, time: now + 5000 })
    expect(await store.hitCounter(key, limit, now + 6000))
      .toEqual({ count: 2, time: now + 5000, newWindow: false, exceeded: false })
  })

  it('gives the counter and the Ban an expiry, so Redis drops them by itself', async () => {
    const root = createInstanceStorage(base)
    roots.push(root)
    const store = createInstanceStore(root)
    const client = root.getMount('shield').driver.getInstance!() as Redis

    for (let i = 0; i <= config.limit.max; i++) {
      await guardRequest(fakeEvent(), store, request, config)
    }

    // Redis keys are `<base>:<shield key>` with `:` as the separator
    const counterTTL = await client.pttl(`${base}:${request.ipKey}`)
    const banTTL = await client.pttl(`${base}:${request.banKey}`)
    // The over-limit counter carries the Ban's end, so it lives as long as the Ban
    expect(counterTTL).toBeGreaterThan((config.limit.ban - 5) * 1000)
    expect(counterTTL).toBeLessThanOrEqual(config.limit.ban * 1000)
    expect(banTTL).toBeGreaterThan((config.limit.ban - 5) * 1000)
    expect(banTTL).toBeLessThanOrEqual(config.limit.ban * 1000)
  })

  it('keeps the later Ban end when instances write a shorter Ban over a longer one', async () => {
    const root = createInstanceStorage(base)
    roots.push(root)
    const [store, other] = [createInstanceStore(root), instance()]
    const client = root.getMount('shield').driver.getInstance!() as Redis
    const now = Date.now()

    // At the same time, from two instances: a read on each, then a write,
    // would let the 600 s Ban written last replace the 3600 s one
    const [longer, shorter] = await Promise.all([
      store.setBan(request.banKey, now + 3_600_000),
      other.setBan(request.banKey, now + 600_000),
    ])
    // Two connections, so either write can reach Redis first: the 600 s one
    // gets back its own end if it lands first, the 3600 s one if it lands last
    expect(longer).toBe(now + 3_600_000)
    expect([now + 600_000, now + 3_600_000]).toContain(shorter)
    expect(await store.getBan(request.banKey)).toBe(now + 3_600_000)
    // The expiry follows the Ban that is kept
    expect(await client.pttl(`${base}:${request.banKey}`)).toBeGreaterThan(3_500_000)
  })

  it('lets exactly max of 100 parallel requests spread over two instances through', async () => {
    const stores = [instance(), instance()]

    const results = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        guardRequest(fakeEvent(), stores[i % 2]!, request, config)),
    )

    expect(results.filter(r => r === undefined)).toHaveLength(5)

    // The burst is over, and both instances see the Ban
    for (const store of stores) {
      expect(await guardRequest(fakeEvent(), store, request, config)).toBeDefined()
    }
  })

  it('registers at most maxPathCounters paths across instances, as { time, ids } unstorage reads', async () => {
    const root = createInstanceStorage(base)
    roots.push(root)
    const stores = [createInstanceStore(root), instance()]
    const key = createPathRegistryKey('2001:db8::1', 'app:')
    const now = Date.now()
    const ids = Array.from({ length: 40 }, (_, i) => i.toString(16).padStart(32, '0'))

    const results = await Promise.all(ids.map((id, i) => stores[i % 2]!.claimPathSlot(key, id, 5, 60, now)))
    expect(results.filter(Boolean)).toHaveLength(5)

    const stored = await prefixStorage(root, 'shield').getItem(key) as { time: number, ids: string }
    expect(stored.time).toBe(now)
    const registered = stored.ids.split(',')
    expect(registered).toHaveLength(5)
    // A registered id stays claimable when the registry is full
    expect(await stores[1]!.claimPathSlot(key, registered[0]!, 5, 60, now + 1000)).toBe(true)
    // A new window starts with an empty registry
    expect(await stores[0]!.claimPathSlot(key, ids.find(id => !registered.includes(id))!, 5, 60, now + 60_000)).toBe(true)

    const client = root.getMount('shield').driver.getInstance!() as Redis
    expect(await client.pttl(`${base}:${key}`)).toBeGreaterThan(55_000)
  })

  it('registers nothing with a cap of 0', async () => {
    const store = instance()
    expect(await store.claimPathSlot(createPathRegistryKey('203.0.113.7'), 'a'.repeat(32), 0, 60)).toBe(false)
  })
})
