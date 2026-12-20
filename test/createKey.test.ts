import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createStorage, type Storage } from 'unstorage'
import fsDriver from 'unstorage/drivers/fs'
import createKey from '../src/runtime/server/utils/createKey'

const counterKey = (path: string, ipAddress = '203.0.113.7', route = '/api') =>
  createKey({ ipAddress, path, route })

describe('createKey with the memory driver', () => {
  it.each(['/api/:login', '/api/login:', '/api//login', '/api\\login'])(
    '%s never shares a counter with /api/login',
    async (variant) => {
      const storage = createStorage()
      await storage.setItem(counterKey('/api/login'), { count: 5, time: 1 })

      expect(await storage.getItem(counterKey(variant))).toBeNull()
    },
  )

  it('keeps counters of different Route rules apart for the same path', async () => {
    const storage = createStorage()
    await storage.setItem(counterKey('/api/login', '203.0.113.7', '/api'), { count: 5, time: 1 })

    expect(await storage.getItem(counterKey('/api/login', '203.0.113.7', '/api/login'))).toBeNull()
  })

  it('keeps the configured prefixes, so the cleanup tasks still find the keys', () => {
    expect(createKey({ ipAddress: '1.2.3.4', path: '/api/login', storageKeyPrefix: 'myapp:' }))
      .toMatch(/^myapp:ip:[0-9a-f]{32}-1\.2\.3\.4$/)
    expect(createKey({ ipAddress: '::1', prefix: 'ban', storageKeyPrefix: 'myapp:' }))
      .toBe('myapp:ban:__1')
  })
})

describe('createKey with the fs driver', () => {
  let base: string
  let storage: Storage

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'shield-key-'))
    storage = createStorage({ driver: fsDriver({ base }) })
  })

  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  it('keeps a path ending in another IP off that client\'s counter', async () => {
    await storage.setItem(counterKey('/api/login/198.51.100.20', '203.0.113.66'), { count: 1, time: 1 })

    await expect(storage.setItem(counterKey('/api/login', '198.51.100.20'), { count: 1, time: 1 }))
      .resolves.toBeUndefined()
  })

  it('stores a 2 KB path as one file and no directories', async () => {
    const longPath = `/api${'/a:b\\c'.repeat(350)}`

    await storage.setItem(counterKey(longPath), { count: 1, time: 1 })

    const entries = await readdir(base, { recursive: true, withFileTypes: true })
    expect(entries.filter(entry => entry.isDirectory()).map(entry => entry.name)).toEqual(['ip'])
    expect(entries.filter(entry => entry.isFile())).toHaveLength(1)
  })
})
