import type { LimitConfiguration } from '../../../type'
import type { CounterHit } from './shieldStore'

/** The part of an ioredis client (or cluster) the counter uses. */
export type RedisClient = {
  eval: (script: string, numKeys: number, ...args: (string | number)[]) => Promise<unknown>
}

/** Where one storage key lives in Redis. */
export type RedisTarget = { client: RedisClient, key: string }

/** The Redis client and real Redis key for a shield key, or undefined when its storage is not Redis. */
export type RedisResolver = (key: string) => RedisTarget | undefined

/** The part of an unstorage storage (such as nitro's `useStorage()`) used to find a key's driver. */
export type MountLookup = {
  getMount: (key?: string) => {
    base: string
    driver: { name?: string, options?: unknown, getInstance?: () => unknown }
  }
}

// unstorage's own key normalization (storage level), so we land on the key it writes
const normalizeStorageKey = (key: string) =>
  key.split('?')[0]?.replace(/[/\\]/g, ':').replace(/:+/g, ':').replace(/^:|:$/g, '') || ''

// The redis driver's `joinKeys(base, key)`
const normalizeDriverKey = (key: string) =>
  key.replace(/[:/\\]/g, ':').replace(/^[:/\\]|[:/\\]$/g, '')
const joinKeys = (...keys: string[]) => keys.map(normalizeDriverKey).filter(Boolean).join(':')

/**
 * Finds out, per key, whether `useStorage(base)` keeps it on unstorage's redis
 * driver, and if so on which client and under which Redis key. Nothing to
 * configure: any other driver resolves to undefined.
 */
export const createRedisResolver = (root: MountLookup, base: string): RedisResolver => (key) => {
  const fullKey = normalizeStorageKey(`${base}:${key}`)
  const mount = root.getMount(fullKey)
  const { driver } = mount
  if (driver.name !== 'redis' || typeof driver.getInstance !== 'function') {
    return undefined
  }
  const driverBase = ((driver.options as { base?: string } | undefined)?.base ?? '').replace(/:$/, '')
  return {
    client: driver.getInstance() as RedisClient,
    key: joinKeys(driverBase, fullKey.slice(mount.base.length)),
  }
}

/**
 * The counting rules of the plain store, in one atomic step. The value stays
 * the `{"count":N,"time":T}` JSON unstorage reads (no cjson, so any Redis
 * build and ioredis-mock run it). Going over the limit also records the Ban's
 * end in the counter: a request on another instance that passed the Ban check
 * before the Ban key was written is then turned away here instead of being
 * counted in the new window. Only one key, so Redis Cluster works too.
 *
 * Returns { count, time, newWindow, exceeded, bannedUntil } (0 for false).
 */
const HIT_SCRIPT = `
local max = tonumber(ARGV[1])
local duration = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local ban = tonumber(ARGV[4])

local raw = redis.call('GET', KEYS[1])
local count, time, bannedUntil
if raw then
  count = tonumber(string.match(raw, '"count"%s*:%s*(%d+)'))
  time = tonumber(string.match(raw, '"time"%s*:%s*(%d+)'))
  bannedUntil = tonumber(string.match(raw, '"bannedUntil"%s*:%s*(%d+)'))
end

-- %.0f, not %d: ms times need 64 bits, and fengari (ioredis-mock) has
-- 32-bit integers. All values are whole numbers, so no decimals appear.
-- The expiry is relative (PEXPIRE, not PEXPIREAT), so a Redis clock that
-- differs from the app's never expires a counter the moment it is written.
local function save(c, t, b, expireAt)
  local value
  if b then
    value = string.format('{"count":%.0f,"time":%.0f,"bannedUntil":%.0f}', c, t, b)
  else
    value = string.format('{"count":%.0f,"time":%.0f}', c, t)
  end
  redis.call('SET', KEYS[1], value)
  redis.call('PEXPIRE', KEYS[1], math.max(1, expireAt - now))
end

if count and time and bannedUntil and now < bannedUntil then
  return {count, time, 0, 0, bannedUntil}
end

if not count or not time or now - time >= duration then
  save(1, now, nil, now + duration)
  return {1, now, 1, 0, 0}
end

count = count + 1
if count > max then
  local untilTime = now + ban
  save(1, now, untilTime, math.max(now + duration, untilTime))
  return {count, time, 0, 1, 0}
end

save(count, time, nil, time + duration)
return {count, time, 0, 0, 0}
`

/** Count one request against the counter at `target` in one atomic script. */
export const hitRedisCounter = async (
  target: RedisTarget,
  limit: Pick<LimitConfiguration, 'max' | 'duration' | 'ban'>,
  now: number,
): Promise<CounterHit> => {
  const reply = await target.client.eval(
    HIT_SCRIPT, 1, target.key,
    limit.max, limit.duration * 1000, now, limit.ban * 1000,
  ) as number[]
  const [count, time, newWindow, exceeded, bannedUntil] = reply.map(Number) as [number, number, number, number, number]
  return {
    count,
    time,
    newWindow: newWindow === 1,
    exceeded: exceeded === 1,
    ...(bannedUntil > 0 ? { bannedUntil } : {}),
  }
}

/**
 * Write a Ban's end time, keeping the stored one when it ends later, in one
 * atomic step: a read then a write would let instances that ban the same IP
 * at the same time replace a longer Ban with a shorter one. The value is the
 * plain number unstorage reads back. Returns the end time that is stored.
 */
const SET_BAN_SCRIPT = `
local untilTime = tonumber(ARGV[1])
local now = tonumber(ARGV[2])

local raw = redis.call('GET', KEYS[1])
local stored = raw and tonumber(raw)
if stored and stored > untilTime then
  untilTime = stored
end

-- %.0f, see HIT_SCRIPT. The reply is a string for the same reason.
local value = string.format('%.0f', untilTime)
redis.call('SET', KEYS[1], value)
redis.call('PEXPIRE', KEYS[1], math.max(1, untilTime - now))
return value
`

/** Ban until `until` (ms) at `target` unless the stored Ban ends later; returns the stored end. */
export const setRedisBan = async (target: RedisTarget, until: number, now: number): Promise<number> =>
  Number(await target.client.eval(SET_BAN_SCRIPT, 1, target.key, until, now))

/**
 * The plain store's path registry rules in one atomic step, so instances
 * sharing the Redis cannot each register a path past the cap. The value stays
 * the `{"time":T,"ids":"a,b"}` JSON unstorage reads. Returns 1 when the id is
 * registered, 0 when the registry is full.
 */
const CLAIM_PATH_SCRIPT = `
local id = ARGV[1]
local cap = tonumber(ARGV[2])
local window = tonumber(ARGV[3])
local now = tonumber(ARGV[4])

local raw = redis.call('GET', KEYS[1])
local time, ids
if raw then
  time = tonumber(string.match(raw, '"time"%s*:%s*(%d+)'))
  ids = string.match(raw, '"ids"%s*:%s*"([%x,]*)"')
end
if not time or not ids or now - time >= window then
  time = now
  ids = ''
end

if ids ~= '' then
  if string.find(',' .. ids .. ',', ',' .. id .. ',', 1, true) then
    return 1
  end
  local _, commas = string.gsub(ids, ',', '')
  if commas + 1 >= cap then
    return 0
  end
  ids = ids .. ',' .. id
elseif cap < 1 then
  return 0
else
  ids = id
end

-- %.0f, see HIT_SCRIPT
redis.call('SET', KEYS[1], string.format('{"time":%.0f,"ids":"%s"}', time, ids))
redis.call('PEXPIRE', KEYS[1], math.max(1, time + window - now))
return 1
`

/** Register counter `id` in the path registry at `target` unless `cap` are already registered. */
export const claimRedisPathSlot = async (
  target: RedisTarget,
  id: string,
  cap: number,
  windowMs: number,
  now: number,
): Promise<boolean> =>
  Number(await target.client.eval(CLAIM_PATH_SCRIPT, 1, target.key, id, cap, windowMs, now)) === 1
