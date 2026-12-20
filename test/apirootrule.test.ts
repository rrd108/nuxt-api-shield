import { fileURLToPath } from 'node:url'
import { rm } from 'node:fs/promises'
import { describe, it, expect, beforeEach } from 'vitest'
import { setup, $fetch } from '@nuxt/test-utils/e2e'

beforeEach(async () => {
  // workaround to clean the storage, see withroutes.test.ts
  const storagePath = fileURLToPath(new URL('../_testApiRootRuleShield', import.meta.url))
  await rm(storagePath, { recursive: true, force: true })
})

const statusOf = (path: string) =>
  $fetch(path, { method: 'GET', retryStatusCodes: [] })
    .then(() => 200)
    .catch((err: { statusCode: number }) => err.statusCode)

describe('shield on the exact /api path, with an /api Route rule', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/apirootrule', import.meta.url)),
  })

  it('limits a handler at /api, counting /api and /api/ together', async () => {
    expect(await statusOf('/api?c=1/1')).toBe(200)
    expect(await statusOf('/api/?c=1/2')).toBe(200)
    // limit.max = 2
    expect(await statusOf('/api?c=1/3')).toBe(429)
  })

  it('leaves a path that only starts with the letters "api" alone', async () => {
    for (let i = 1; i <= 4; i++) {
      expect(await statusOf(`/apiv2?c=2/${i}`)).toBe(200)
    }
  })
})
