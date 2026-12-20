import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStorage, type Driver, type Storage } from 'unstorage'
import { createShieldStore, type ShieldStore } from '../src/runtime/server/utils/shieldStore'

const limit = { max: 2, duration: 10, ban: 60 }

/**
 * A memory driver that honours the `ttl` option (seconds) the way TTL-capable
 * drivers such as redis do: an expired key reads as missing.
 */
const ttlMemoryDriver = (): Driver => {
  const data = new Map<string, { value: unknown, expiresAt?: number }>()
  const live = (key: string) => {
    const entry = data.get(key)
    if (entry?.expiresAt !== undefined && Date.now() >= entry.expiresAt) {
      data.delete(key)
      return undefined
    }
    return entry
  }
  return {
    name: 'ttl-memory',
    hasItem: key => live(key) !== undefined,
    getItem: key => live(key)?.value ?? null,
    setItem(key, value, opts) {
      data.set(key, { value, expiresAt: opts?.ttl ? Date.now() + opts.ttl * 1000 : undefined })
    },
    removeItem: (key) => { data.delete(key) },
    getKeys: () => [...data.keys()].filter(key => live(key) !== undefined),
  }
}

describe('shield store', () => {
  let storage: Storage
  let store: ShieldStore

  beforeEach(() => {
    storage = createStorage()
    store = createShieldStore(storage)
  })

  it('starts a new window on the first request', async () => {
    expect(await store.hitCounter('ip:a', limit, 1000))
      .toEqual({ count: 1, time: 1000, newWindow: true, exceeded: false })
    expect(await storage.getItem('ip:a')).toEqual({ count: 1, time: 1000 })
  })

  it('counts requests inside the window', async () => {
    await store.hitCounter('ip:a', limit, 1000)
    expect(await store.hitCounter('ip:a', limit, 2000))
      .toEqual({ count: 2, time: 1000, newWindow: false, exceeded: false })
    expect(await storage.getItem('ip:a')).toEqual({ count: 2, time: 1000 })
  })

  it('reports the over-limit count and resets the stored counter', async () => {
    await store.hitCounter('ip:a', limit, 1000)
    await store.hitCounter('ip:a', limit, 2000)
    expect(await store.hitCounter('ip:a', limit, 3000))
      .toEqual({ count: 3, time: 1000, newWindow: false, exceeded: true })
    expect(await storage.getItem('ip:a')).toEqual({ count: 1, time: 3000 })
  })

  it('starts a new window once the duration has passed', async () => {
    await store.hitCounter('ip:a', limit, 1000)
    await store.hitCounter('ip:a', limit, 2000)
    expect(await store.hitCounter('ip:a', limit, 11_000))
      .toEqual({ count: 1, time: 11_000, newWindow: true, exceeded: false })
  })

  it('stores a Ban as its end time', async () => {
    expect(await store.getBan('ban:a')).toBeNull()
    await store.setBan('ban:a', 5000)
    expect(await storage.getItem('ban:a')).toBe(5000)
    expect(await store.getBan('ban:a')).toBe(5000)
  })

  it('keeps the later end time when a shorter Ban is written over a longer one', async () => {
    expect(await store.setBan('ban:a', 9000)).toBe(9000)
    expect(await store.setBan('ban:a', 6000)).toBe(9000)
    expect(await store.getBan('ban:a')).toBe(9000)
    // A longer one still extends it
    expect(await store.setBan('ban:a', 12_000)).toBe(12_000)
    expect(await store.getBan('ban:a')).toBe(12_000)
  })

  it('reads a Ban stored as a numeric string and ignores a malformed one', async () => {
    await storage.setItem('ban:a', '5000')
    expect(await store.getBan('ban:a')).toBe(5000)
    await storage.setItem('ban:b', 'not-a-number')
    expect(await store.getBan('ban:b')).toBeNull()
  })

  describe('on a driver with storage TTLs', () => {
    let ttlStorage: Storage
    let ttlStore: ShieldStore

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(1000)
      ttlStorage = createStorage({ driver: ttlMemoryDriver() })
      ttlStore = createShieldStore(ttlStorage)
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('drops a counter once its window is over, without any cleanup task', async () => {
      await ttlStore.hitCounter('ip:a', limit, 1000)
      vi.setSystemTime(10_999)
      expect(await ttlStorage.getItem('ip:a')).toEqual({ count: 1, time: 1000 })
      vi.setSystemTime(11_000)
      expect(await ttlStorage.getItem('ip:a')).toBeNull()
    })

    it('keeps the window end as the expiry when counting inside the window', async () => {
      await ttlStore.hitCounter('ip:a', limit, 1000)
      vi.setSystemTime(6000)
      await ttlStore.hitCounter('ip:a', limit, 6000)
      vi.setSystemTime(10_999)
      expect(await ttlStorage.getItem('ip:a')).toEqual({ count: 2, time: 1000 })
      vi.setSystemTime(11_000)
      expect(await ttlStorage.getItem('ip:a')).toBeNull()
    })

    it('gives the counter reset by going over the limit a full window', async () => {
      await ttlStore.hitCounter('ip:a', limit, 1000)
      await ttlStore.hitCounter('ip:a', limit, 1000)
      vi.setSystemTime(5000)
      await ttlStore.hitCounter('ip:a', limit, 5000)
      vi.setSystemTime(14_999)
      expect(await ttlStorage.getItem('ip:a')).toEqual({ count: 1, time: 5000 })
      vi.setSystemTime(15_000)
      expect(await ttlStorage.getItem('ip:a')).toBeNull()
    })

    it('drops a Ban once it has ended, without any cleanup task', async () => {
      await ttlStore.setBan('ban:a', 61_000)
      vi.setSystemTime(60_999)
      expect(await ttlStore.getBan('ban:a')).toBe(61_000)
      vi.setSystemTime(61_000)
      expect(await ttlStorage.getItem('ban:a')).toBeNull()
    })
  })

  describe('withLock', () => {
    // Let the lock finish its bookkeeping after the tasks settle
    const idle = () => new Promise(resolve => setImmediate(resolve))

    const deferred = () => {
      let resolve!: () => void
      const promise = new Promise<void>(r => (resolve = r))
      return { promise, resolve }
    }

    it('runs tasks for one key one after another', async () => {
      const order: string[] = []
      const gate = deferred()
      const first = store.withLock('ip:a', async () => {
        order.push('first start')
        await gate.promise
        order.push('first end')
      })
      const second = store.withLock('ip:a', async () => {
        order.push('second')
      })
      await Promise.resolve()
      gate.resolve()
      await Promise.all([first, second])
      expect(order).toEqual(['first start', 'first end', 'second'])
    })

    it('does not make a task wait for another key', async () => {
      const gate = deferred()
      const blocked = store.withLock('ip:a', () => gate.promise)
      expect(await store.withLock('ip:b', async () => 'done')).toBe('done')
      gate.resolve()
      await blocked
    })

    it('forgets a key once its tasks are done', async () => {
      await Promise.all([
        store.withLock('ip:a', async () => 1),
        store.withLock('ip:a', async () => 2),
        store.withLock('ip:b', async () => 3),
      ])
      await idle()
      expect(store.lockCount()).toBe(0)
    })

    it('runs the next task and forgets the key after a task throws', async () => {
      const failed = store.withLock('ip:a', async () => {
        throw new Error('storage down')
      })
      const next = store.withLock('ip:a', async () => 'ran')
      await expect(failed).rejects.toThrow('storage down')
      expect(await next).toBe('ran')
      await idle()
      expect(store.lockCount()).toBe(0)
    })
  })
})
