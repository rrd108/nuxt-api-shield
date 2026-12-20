import type { LimitConfiguration } from '../../../type'
import type { RateLimit } from '../types/RateLimit'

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
}

/**
 * The only place that reads and writes rate-limit counters and Bans.
 * Key format and stored value shapes are those the cleanup tasks expect:
 * a counter is `{ count, time }`, a Ban is its end time in ms.
 */
export type ShieldStore = {
  /** Count one request against a counter key, under the given limit. */
  hitCounter: (key: string, limit: Pick<LimitConfiguration, 'max' | 'duration'>, now?: number) => Promise<CounterHit>
  /** The Ban's end time (ms), or null when there is none or the stored value is not a number. */
  getBan: (key: string) => Promise<number | null>
  setBan: (key: string, until: number) => Promise<void>
  clearBan: (key: string) => Promise<void>
}

/** The part of an unstorage storage (such as `useStorage('shield')`) the store uses. */
export type KeyValueStorage = {
  getItem: (key: string) => Promise<unknown>
  setItem: (key: string, value: unknown) => Promise<void>
  removeItem: (key: string) => Promise<void>
}

export const createShieldStore = (storage: KeyValueStorage): ShieldStore => ({
  async hitCounter(key, limit, now = Date.now()) {
    const state = await storage.getItem(key) as RateLimit | null

    if (!state || (now - state.time) / 1000 >= limit.duration) {
      await storage.setItem(key, { count: 1, time: now })
      return { count: 1, time: now, newWindow: true, exceeded: false }
    }

    const count = state.count + 1
    const exceeded = count > limit.max
    // Going over the limit starts a new window, so the count after the Ban starts at 1
    await storage.setItem(key, exceeded ? { count: 1, time: now } : { count, time: state.time })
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
    await storage.setItem(key, until)
  },

  async clearBan(key) {
    await storage.removeItem(key)
  },
})
