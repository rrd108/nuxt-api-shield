import { defineEventHandler } from 'h3'

// Calls a protected route through Nitro's internal fetch, the way useFetch and
// $fetch do during server-side rendering. Such calls have no client address.
export default defineEventHandler(async () => {
  const statuses: number[] = []
  for (let i = 0; i < 4; i++) {
    try {
      const response = await $fetch.raw('/api/basicexample', { retry: 0 })
      statuses.push(response.status)
    }
    catch (error) {
      statuses.push((error as { statusCode?: number }).statusCode ?? 0)
    }
  }
  return statuses
})
