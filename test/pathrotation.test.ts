import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'
import { setup, fetch } from '@nuxt/test-utils/e2e'

describe('global mode with rotating paths', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/pathrotation', import.meta.url)),
  })

  it('bans a client that sends every request to a new random path', async () => {
    // maxPathCounters: 2, max: 2. Two paths get their own counter (1 each),
    // every later path shares the overflow counter, which goes over the limit
    // on its 3rd request: the 5th request in all. Paths with no handler are
    // counted too, so only where the 429 lands matters.
    const statuses: number[] = []
    for (let i = 0; i < 5; i++) {
      const response = await fetch(`/api/random-${i}-${Math.random().toString(36).slice(2)}`)
      statuses.push(response.status === 429 ? 429 : 0)
    }
    expect(statuses).toEqual([0, 0, 0, 0, 429])

    // The Ban covers real routes too
    expect((await fetch('/api/example')).status).toBe(429)
  })
})
