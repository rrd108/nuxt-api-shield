import { defineNuxtConfig } from 'nuxt/config'
import nuxtApiShield from '../../../src/module'

export default defineNuxtConfig({
  modules: [nuxtApiShield],
  nitro: {
    storage: {
      shield: {
        driver: 'memory',
      },
    },
  },
  nuxtApiShield: {
    limit: {
      max: 2,
      duration: 30,
      ban: 30,
    },
    delayOnBan: false,
    maxPathCounters: 2,
  },
})
