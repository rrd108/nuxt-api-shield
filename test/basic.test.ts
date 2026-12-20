import { fileURLToPath } from 'node:url'
import { rm } from 'node:fs/promises'
import { beforeEach, describe, it, expect } from 'vitest'
import { setup, $fetch } from '@nuxt/test-utils/e2e'
import { createStorage } from 'unstorage'
import fsDriver from 'unstorage/drivers/fs'
import createKey from '../src/runtime/server/utils/createKey'
import type { ApiResponse } from './ApiResponse'

// TODO get these from the config
const nuxtConfigBan = 4

describe('shield', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/basic', import.meta.url)),
  })

  beforeEach(async () => {
    // await useStorage("shield").clear(); TODO waiting for https://github.com/nuxt/test-utils/issues/531
    // this is a workaround to clean the storage
    const storagePath = fileURLToPath(new URL('../_testBasicShield', import.meta.url))
    await rm(storagePath, { recursive: true, force: true })
  })

  it('respond to api call 2 times (limit.max, limit.duration) and rejects the 3rd call', async () => {
    // req.count = 1
    let response = await $fetch('/api/basicexample?c=1/1', {
      method: 'GET',
      retryStatusCodes: [],
    })
    expect((response as ApiResponse).name).toBe('Gauranga')

    // req.count = 2
    response = await $fetch('/api/basicexample?c=1/2', {
      method: 'GET',
      retryStatusCodes: [],
    })
    expect((response as ApiResponse).name).toBe('Gauranga')

    try {
      // req.count = 3
      // as limit.max = 2, this should throw 429 and ban for 3 seconds (limit.ban)
      await expect(async () =>
        $fetch('/api/basicexample?c=1/3', { method: 'GET', retryStatusCodes: [] }),
      ).rejects.toThrowError()
    }
    catch (err) {
      const typedErr = err as { statusCode: number, statusMessage: string }
      expect(typedErr.statusCode).toBe(429)
      expect(typedErr.statusMessage).toBe('Leave me alone')
    }
  })

  it('respond to the 2nd api call when more then limit.duration time passes', async () => {
    // see #13
    // req.count = 1
    await $fetch('/api/basicexample?c=2/1', {
      method: 'GET',
      retryStatusCodes: [],
    })

    // req.count = 2
    const response = await $fetch('/api/basicexample?c=2/2', {
      method: 'GET',
      retryStatusCodes: [],
    })
    expect((response as ApiResponse).name).toBe('Gauranga')
  })

  it('respond to api call after limit.ban expires', async () => {
    // req.count reset here
    await $fetch('/api/basicexample?c=3/1', { method: 'GET', retryStatusCodes: [] }) // req.count = 1
    await $fetch('/api/basicexample?c=3/2', { method: 'GET', retryStatusCodes: [] }) // req.count = 2
    try {
      // req.count = 3
      await expect(async () =>
        $fetch('/api/basicexample?c=3/3', { method: 'GET', retryStatusCodes: [] }),
      ).rejects.toThrowError()
    }
    catch (err) {
      const typedErr = err as {
        response: Response
        statusCode: number
        statusMessage: string
      }
      expect(typedErr.statusCode).toBe(429)
      expect(typedErr.statusMessage).toBe('Leave me alone')
      // retry-after = req.count (4) + 2
      expect(typedErr.response.headers.get('Retry-After')).toBe('6')
    }

    // wait for the 3 sec ban to expire, added 1 sec for CI
    await new Promise(resolve => setTimeout(resolve, (nuxtConfigBan + 1) * 1000))
    const response = await $fetch('/api/basicexample?c=3/4', {
      method: 'GET',
      retryStatusCodes: [],
    })
    expect((response as ApiResponse).name).toBe('Gauranga')
  })

  it('should delay the 429 response by 1 second when delayOnBan is true', async () => {
    await $fetch('/api/basicexample?c=delay/1', { method: 'GET', retryStatusCodes: [] })
    await $fetch('/api/basicexample?c=delay/2', { method: 'GET', retryStatusCodes: [] })
    const start = Date.now()
    try {
      await $fetch('/api/basicexample?c=delay/3', { method: 'GET', retryStatusCodes: [] })
      throw new Error('Expected 429')
    }
    catch (err) {
      const typedErr = err as { statusCode: number }
      const elapsed = Date.now() - start
      expect(elapsed).toBeGreaterThanOrEqual(900)
      expect(typedErr.statusCode).toBe(429)
    }
  })

  it('should enforce ban period after rate limit duration expires (issue #77)', async () => {
    // 1. Exceed the limit (2 requests in 3 seconds)
    await $fetch('/api/basicexample?c=77/1', { method: 'GET', retryStatusCodes: [] })
    await $fetch('/api/basicexample?c=77/2', { method: 'GET', retryStatusCodes: [] })
    try {
      await $fetch('/api/basicexample?c=77/3', { method: 'GET', retryStatusCodes: [] })
      throw new Error('Nem dobott hibát a 3. kérésnél!')
    }
    catch (err) {
      const typedErr = err as { statusCode: number, statusMessage: string }
      expect(typedErr.statusCode).toBe(429)
    }

    // 2. Wait after the duration (2 seconds), but still within the ban (4 seconds)
    await new Promise(resolve => setTimeout(resolve, 2500))
    try {
      await $fetch('/api/basicexample?c=77/4', { method: 'GET', retryStatusCodes: [] })
      throw new Error('Nem dobott hibát a ban idő alatt!')
    }
    catch (err) {
      const typedErr = err as { statusCode: number, statusMessage: string }
      expect(typedErr.statusCode).toBe(429)
    }

    // 3. Wait for the ban to expire
    await new Promise(resolve => setTimeout(resolve, 2000))
    const response = await $fetch('/api/basicexample?c=77/5', { method: 'GET', retryStatusCodes: [] })
    expect((response as ApiResponse).name).toBe('Gauranga')
  })

  it('does not expose the module config in the rendered page', async () => {
    const html = await $fetch<string>('/', { method: 'GET', retryStatusCodes: [] })
    expect(html).toContain('<div')
    expect(html).not.toContain('nuxtApiShield')
  })

  it('never counts or bans internal calls that have no client IP', async () => {
    // A Ban on the placeholder, as older versions could store it.
    const storage = createStorage({
      driver: fsDriver({ base: fileURLToPath(new URL('../_testBasicShield', import.meta.url)) }),
    })
    await storage.setItem(createKey({ ipAddress: 'unKnownIP', prefix: 'ban' }), Date.now() + 60_000)

    // limit.max is 2, so a counted 3rd call would get 429.
    const statuses = await $fetch<number[]>('/internal-calls', { method: 'GET', retryStatusCodes: [] })
    expect(statuses).toEqual([200, 200, 200, 200])
    expect((await storage.getKeys('ip')).filter(key => key.endsWith('-unKnownIP'))).toEqual([])
  })
})
