import { beforeEach, describe, expect, it } from 'vitest'
import { createStorage, type Storage } from 'unstorage'
import { createShieldStore, type ShieldStore } from '../src/runtime/server/utils/shieldStore'

const limit = { max: 2, duration: 10, ban: 60 }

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

  it('stores a Ban as its end time and clears it', async () => {
    expect(await store.getBan('ban:a')).toBeNull()
    await store.setBan('ban:a', 5000)
    expect(await storage.getItem('ban:a')).toBe(5000)
    expect(await store.getBan('ban:a')).toBe(5000)
    await store.clearBan('ban:a')
    expect(await store.getBan('ban:a')).toBeNull()
  })

  it('reads a Ban stored as a numeric string and ignores a malformed one', async () => {
    await storage.setItem('ban:a', '5000')
    expect(await store.getBan('ban:a')).toBe(5000)
    await storage.setItem('ban:b', 'not-a-number')
    expect(await store.getBan('ban:b')).toBeNull()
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
