import { fileURLToPath } from 'node:url'
import { rm } from 'node:fs/promises'
import { describe, it, expect, beforeEach } from 'vitest'
import { setup, $fetch } from '@nuxt/test-utils/e2e'

beforeEach(async () => {
  // workaround to clean the storage, see withroutes.test.ts
  const storagePath = fileURLToPath(new URL('../_testXForwardedForShield', import.meta.url))
  await rm(storagePath, { recursive: true, force: true })
})

const statusOf = (xForwardedFor: string, path = '/api/example') =>
  $fetch(path, {
    method: 'GET',
    retryStatusCodes: [],
    headers: { 'X-Forwarded-For': xForwardedFor },
  })
    .then(() => 200)
    .catch((err: { statusCode: number }) => err.statusCode)

describe('shield with trustXForwardedFor behind one proxy', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/xforwardedfor', import.meta.url)),
  })

  it('cannot be bypassed by rotating the client-supplied leftmost entry', async () => {
    expect(await statusOf('1.1.1.1, 203.0.113.7')).toBe(200)
    expect(await statusOf('2.2.2.2, 203.0.113.7')).toBe(200)
    expect(await statusOf('3.3.3.3, 203.0.113.7')).toBe(429)
  })

  it('does not let a client get another IP banned by spoofing it', async () => {
    // attacker spoofs the victim as the leftmost entry; the proxy appends the real address
    expect(await statusOf('198.51.100.9, 203.0.113.66')).toBe(200)
    expect(await statusOf('198.51.100.9, 203.0.113.66')).toBe(200)
    expect(await statusOf('198.51.100.9, 203.0.113.66')).toBe(429)
    // the victim, arriving through the same proxy, is not banned
    expect(await statusOf('198.51.100.9')).toBe(200)
  })

  it('does not let a path that ends in another IP lock that client out', async () => {
    // the attacker's counter for /api/example/198.51.100.20 must not occupy
    // the place of the victim's counter for /api/example
    await statusOf('203.0.113.66', '/api/example/198.51.100.20')
    expect(await statusOf('198.51.100.20')).toBe(200)
  })

  it('reads a client entry with a port, so the port cannot give a fresh counter', async () => {
    expect(await statusOf('203.0.113.7:1111')).toBe(200)
    expect(await statusOf('203.0.113.7:2222')).toBe(200)
    expect(await statusOf('203.0.113.7:3333')).toBe(429)
    // another client behind the same proxy is not affected
    expect(await statusOf('[2001:db8::1]:4444')).toBe(200)
  })

  it('never counts or bans the proxy when the header has no usable entry', async () => {
    const statuses = []
    for (let i = 0; i < 4; i++) statuses.push(await statusOf('not-an-ip'))
    expect(statuses).toEqual([200, 200, 200, 200])
    // the proxy (connection) address was not banned for real clients
    expect(await statusOf('198.51.100.30')).toBe(200)
  })
})
