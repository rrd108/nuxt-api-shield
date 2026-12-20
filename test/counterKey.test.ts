import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createStorage, type Storage } from 'unstorage'
import type { ResolvedShieldConfig } from '../src/type'
import { createShieldStore, type ShieldStore } from '../src/runtime/server/utils/shieldStore'
import { resolveCounterKey } from '../src/runtime/server/utils/counterKey'
import { findBestMatchingRoute } from '../src/runtime/server/utils/routes'
import { resolveShieldConfig } from '../src/resolveConfig'

const ip = '203.0.113.7'

const configWith = (options: Parameters<typeof resolveShieldConfig>[0]['inline']): ResolvedShieldConfig =>
  resolveShieldConfig({ inline: options }).config

/** The counter key the middleware would use for this path. */
const keyFor = (store: ShieldStore, config: ResolvedShieldConfig, path: string, requestIP = ip) =>
  resolveCounterKey(store, config, path, findBestMatchingRoute(path, config)!, requestIP)

describe('resolveCounterKey', () => {
  let storage: Storage
  let store: ShieldStore

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000_000)
    storage = createStorage()
    store = createShieldStore(storage)
  })

  describe('with a prefix Route rule', () => {
    const config = configWith({ routes: ['/api/auth'] })

    it('gives every path under the prefix one counter per IP', async () => {
      const a = await keyFor(store, config, '/api/auth/a')
      expect(await keyFor(store, config, '/api/auth/b')).toBe(a)
      expect(await keyFor(store, config, '/api/auth')).toBe(a)
      expect(await keyFor(store, config, '/api/auth/x/y/z')).toBe(a)
    })

    it('keeps IPs apart', async () => {
      expect(await keyFor(store, config, '/api/auth/a', '198.51.100.1'))
        .not.toBe(await keyFor(store, config, '/api/auth/a'))
    })

    it('stores no path registry', async () => {
      await keyFor(store, config, '/api/auth/a')
      await keyFor(store, config, '/api/auth/b')
      expect(await storage.getKeys()).toEqual([])
    })
  })

  describe('in global mode', () => {
    const config = configWith({ limit: { duration: 60 }, maxPathCounters: 2 })

    it('gives each path its own counter up to the cap', async () => {
      const a = await keyFor(store, config, '/api/a')
      const b = await keyFor(store, config, '/api/b')
      expect(a).not.toBe(b)
      // A path seen before keeps its counter
      expect(await keyFor(store, config, '/api/a')).toBe(a)
    })

    it('sends every new path past the cap to one overflow counter', async () => {
      const a = await keyFor(store, config, '/api/a')
      const b = await keyFor(store, config, '/api/b')
      const c = await keyFor(store, config, '/api/c')
      const random = await keyFor(store, config, `/api/${Math.random()}`)

      expect(c).toBe(random)
      expect([a, b]).not.toContain(c)
      // Paths registered before the cap was reached keep their own counters
      expect(await keyFor(store, config, '/api/a')).toBe(a)
      expect(await keyFor(store, config, '/api/b')).toBe(b)
    })

    it('does not grow storage when a client rotates random paths', async () => {
      const keys = new Set<string>()
      for (let i = 0; i < 200; i++) {
        keys.add(await keyFor(store, config, `/api/${i}-${Math.random()}`))
      }
      // Two path counters and the overflow counter
      expect(keys.size).toBe(3)
    })

    it('caps each IP on its own', async () => {
      await keyFor(store, config, '/api/a')
      await keyFor(store, config, '/api/b')
      const other = '198.51.100.1'
      const otherA = await keyFor(store, config, '/api/c', other)
      const otherB = await keyFor(store, config, '/api/d', other)
      expect(otherA).not.toBe(otherB)
    })

    it('starts a fresh registry once the global duration has passed', async () => {
      await keyFor(store, config, '/api/a')
      await keyFor(store, config, '/api/b')
      const overflow = await keyFor(store, config, '/api/c')

      vi.setSystemTime(1_000_000 + 60_000)
      expect(await keyFor(store, config, '/api/c')).not.toBe(overflow)
    })

    it('registers concurrent new paths one at a time', async () => {
      const keys = await Promise.all(
        Array.from({ length: 20 }, (_, i) => keyFor(store, config, `/api/p${i}`)),
      )
      expect(new Set(keys).size).toBe(3)
    })

    it('puts every path on the overflow counter when the cap is 0', async () => {
      const zero = configWith({ maxPathCounters: 0 })
      const a = await keyFor(store, zero, '/api/a')
      expect(await keyFor(store, zero, '/api/b')).toBe(a)
      expect(await storage.getKeys()).toEqual([])
    })

    it('keeps the registry under the app\'s storageKeyPrefix', async () => {
      const prefixed = configWith({ maxPathCounters: 2, storageKeyPrefix: 'app:' })
      await keyFor(store, prefixed, '/api/a')
      const keys = await storage.getKeys()
      expect(keys).toHaveLength(1)
      expect(keys[0]).toMatch(/^app:ip:/)
    })
  })

  it('keeps wildcard rules on one counter per pattern', async () => {
    const config = configWith({ routes: [{ path: '/api/users/*/posts', pattern: true }] })
    expect(await keyFor(store, config, '/api/users/1/posts'))
      .toBe(await keyFor(store, config, '/api/users/2/posts'))
  })
})
