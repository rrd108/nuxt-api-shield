import { defineNuxtConfig } from 'nuxt/config'
import nuxtApiShield from '../../../src/module'

// No routes: the default mode shields every /api path, /api itself included.
export default defineNuxtConfig({
  modules: [nuxtApiShield],
  nitro: {
    storage: {
      shield: {
        driver: 'fs',
        base: '_testApiRootShield',
      },
    },
  },
  nuxtApiShield: {
    limit: {
      max: 2,
      duration: 3,
      ban: 10,
    },
    log: { path: '', attempts: 0 },
  },
})
