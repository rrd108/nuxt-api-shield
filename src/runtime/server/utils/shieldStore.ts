import type { LimitConfiguration } from '../../../type'
import type { RateLimit } from '../types/RateLimit'
import { hitRedisCounter, type RedisResolver } from './redisCounter'

/** What one request did to its counter. */
export type CounterHit = {
  /** The request's count in the window it was counted in. */
  count: number
  /** When that window started (ms). */
  time: number
  /** True when the request started a new window. */
  newWindow: boolean
  /** True when the count went over the limit; the stored counter is then reset to a new window. */
  exceeded: boolean
  /**
   * Redis only: the counter already holds a running Ban, written by another
   * instance after this request's Ban check. The request was not counted and
   * must be rejected until this time (ms).
   */
  bannedUntil?: number
}

/**
 * The only place that reads and writes rate-limit counters and Bans.
 * Key format and stored value shapes are those the cleanup tasks expect:
 * a counter is `{ count, time }`, a Ban is its end time in ms.
 */
export type ShieldStore = {
  /** Count one request against a counter key, under the given limit. */
  hitCounter: (key: string, limit: Pick<LimitConfiguration, 'max' | 'duration' | 'ban'>, now?: number) => Promise<CounterHit>
  /** The Ban's end time (ms), or null when there is none or the stored value is not a number. */
  getBan: (key: string) => Promise<number | null>
  setBan: (key: string, until: number) => Promise<void>
  clearBan: (key: string) => Promise<void>
  /**
   * Run `task` once every earlier task for the same key has finished, so a
   * read → change → write on that key is not interleaved with another one
   * in this process. Tasks for different keys run side by side.
   */
  withLock: <T>(key: string, task: () => Promise<T>) => Promise<T>
  /** How many keys have a task running or waiting. 0 when the shield is idle. */
  lockCount: () => number
}

/** The part of an unstorage storage (such as `useStorage('shield')`) the store uses. */
export type KeyValueStorage = {
  getItem: (key: string) => Promise<unknown>
  /** `ttl` is in seconds; drivers that support it delete the key once it runs out. */
  setItem: (key: string, value: unknown, opts?: { ttl?: number }) => Promise<void>
  removeItem: (key: string) => Promise<void>
}

export type ShieldStoreOptions = {
  /**
   * Finds keys kept on Redis. Their counters are then counted by one atomic
   * script, so several app instances sharing the Redis cannot race each other
   * past the limit. Other keys use the read → write below, which `withLock`
   * makes safe inside one process only.
   */
  redis?: RedisResolver
}

/**
 * Whole seconds from `now` until `expiresAt` (ms), at least 1: drivers take
 * TTLs in whole seconds, and 0 would mean no expiry at all.
 */
const ttlUntil = (expiresAt: number, now: number): number =>
  Math.max(1, Math.ceil((expiresAt - now) / 1000))

export const createShieldStore = (storage: KeyValueStorage, options: ShieldStoreOptions = {}): ShieldStore => {
  // The last task queued for each key, as a promise that never rejects
  const locks = new Map<string, Promise<void>>()

  return {
    async hitCounter(key, limit, now = Date.now()) {
      const redis = options.redis?.(key)
      if (redis) {
        return hitRedisCounter(redis, limit, now)
      }

      // Each write expires when the window it holds ends
      const save = (count: number, time: number) =>
        storage.setItem(key, { count, time }, { ttl: ttlUntil(time + limit.duration * 1000, now) })

      const state = await storage.getItem(key) as RateLimit | null

      if (!state || (now - state.time) / 1000 >= limit.duration) {
        await save(1, now)
        return { count: 1, time: now, newWindow: true, exceeded: false }
      }

      const count = state.count + 1
      const exceeded = count > limit.max
      // Going over the limit starts a new window, so the count after the Ban
      // starts at 1. Unlike on Redis, the counter does not hold the Ban's end
      // here, so it may expire before the Ban does: the Ban key covers that.
      await (exceeded ? save(1, now) : save(count, state.time))
      return { count, time: state.time, newWindow: false, exceeded }
    },

    async getBan(key) {
      const raw = await storage.getItem(key)
      if (!raw) {
        return null
      }
      const until = typeof raw === 'number' ? raw : Number(raw)
      return Number.isNaN(until) ? null : until
    },

    async setBan(key, until) {
      await storage.setItem(key, until, { ttl: ttlUntil(until, Date.now()) })
    },

    async clearBan(key) {
      await storage.removeItem(key)
    },

    withLock(key, task) {
      const run = (locks.get(key) ?? Promise.resolve()).then(task)
      // The next task waits for this one whether it succeeded or failed, so
      // one failing request does not block the key for good.
      const tail = run.then(() => {}, () => {})
      locks.set(key, tail)
      // Drop the key once no newer task has queued behind this one
      void tail.then(() => {
        if (locks.get(key) === tail) {
          locks.delete(key)
        }
      })
      return run
    },

    lockCount() {
      return locks.size
    },
  }
}
