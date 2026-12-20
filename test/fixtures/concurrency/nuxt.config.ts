import { defineNuxtConfig } from 'nuxt/config'
import nuxtApiShield from '../../../src/module'

export default defineNuxtConfig({
  modules: [nuxtApiShield],
  nitro: {
    storage: {
      shield: {
        // fs leaves a real gap between reading and writing a counter
        driver: 'fs',
        base: '_testConcurrencyShield',
      },
    },
  },
  nuxtApiShield: {
    // A long window and Ban, so neither runs out during the burst
    limit: {
      max: 5,
      duration: 60,
      ban: 60,
    },
    errorMessage: 'Leave me alone',
  },
})
