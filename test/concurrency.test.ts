import { fileURLToPath } from 'node:url'
import { rm } from 'node:fs/promises'
import { describe, it, expect } from 'vitest'
import { setup, $fetch } from '@nuxt/test-utils/e2e'

describe('concurrent requests', async () => {
  await rm(fileURLToPath(new URL('../_testConcurrencyShield', import.meta.url)), { recursive: true, force: true })

  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/concurrency', import.meta.url)),
  })

  it('lets exactly max of 100 parallel requests from one IP through and bans the IP', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 100 }, () =>
        $fetch('/api/login', { method: 'POST', retry: 0 }),
      ),
    )

    const passed = results.filter(r => r.status === 'fulfilled')
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
    expect(passed).toHaveLength(5)
    expect(rejected.map(r => r.reason.statusCode)).toEqual(Array(95).fill(429))

    // The burst is over, and the IP is still banned
    await expect($fetch('/api/login', { method: 'POST', retry: 0 }))
      .rejects.toMatchObject({ statusCode: 429 })
  })
})
