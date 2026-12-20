import { fileURLToPath } from 'node:url'
import { rm } from 'node:fs/promises'
import { describe, it, expect, beforeEach } from 'vitest'
import { setup, $fetch, fetch } from '@nuxt/test-utils/e2e'
import type { ApiResponse } from './ApiResponse'

beforeEach(async () => {
  // await useStorage("shield").clear(); TODO waiting for https://github.com/nuxt/test-utils/issues/531
  // this is a workaround to clean the storage
  const storagePath = fileURLToPath(new URL('../_testWithRoutesShield', import.meta.url))
  await rm(storagePath, { recursive: true, force: true })
})

describe('shield with /api/v3 route', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/withroutes', import.meta.url)),
  })

  it('respond to api call 2 times (limit.max, limit.duration) and rejects the 3rd call if the route matches the routes option', async () => {
    // req.count = 1
    let response = await $fetch('/api/v3/example?c=1/1', {
      method: 'GET',
      retryStatusCodes: [],
    })
    expect((response as ApiResponse).name).toBe('Gauranga')

    // req.count = 2
    response = await $fetch('/api/v3/example?c=1/2', {
      method: 'GET',
      retryStatusCodes: [],
    })
    expect((response as ApiResponse).name).toBe('Gauranga')

    try {
      // req.count = 3
      // as limit.max = 2, this should throw 429 and ban for 3 seconds (limit.ban)
      await expect(async () =>
        $fetch('/api/v3/example?c=1/3', { method: 'GET', retryStatusCodes: [] }),
      ).rejects.toThrowError()
    }
    catch (err) {
      const typedErr = err as { statusCode: number, statusMessage: string }
      expect(typedErr.statusCode).toBe(429)
      expect(typedErr.statusMessage).toBe('Leave me alone')
    }
  })

  it('respond to api call 2 times (limit.max, limit.duration) and accept the 3rd call if the route does not matches the routes option', async () => {
    // req.count = 1
    let response = await $fetch('/api/v2/example?c=2/1', {
      method: 'GET',
      retryStatusCodes: [],
    })
    expect((response as ApiResponse).name).toBe('Gauranga')

    // req.count = 2
    response = await $fetch('/api/v2/example?c=2/2', {
      method: 'GET',
      retryStatusCodes: [],
    })
    expect((response as ApiResponse).name).toBe('Gauranga')

    // req.count = 3
    response = await $fetch('/api/v2/example?c=2/3', {
      method: 'GET',
      retryStatusCodes: [],
    })
    expect((response as ApiResponse).name).toBe('Gauranga')
  })

  it('shares one counter for every path under a prefix rule, so changing the path does not reset it', async () => {
    // limit.max = 2 for the /api/v3 prefix; paths with no handler are counted too
    const statuses: number[] = []
    for (const path of ['/api/v3/a', '/api/v3/b', '/api/v3/c']) {
      statuses.push((await fetch(path)).status === 429 ? 429 : 0)
    }
    expect(statuses).toEqual([0, 0, 429])
  })
})
