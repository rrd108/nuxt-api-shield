import { defineNuxtConfig } from 'nuxt/config'
import nuxtApiShield from '../../../src/module'

// An /api Route rule covers /api itself, as well as every path below it.
export default defineNuxtConfig({
  modules: [nuxtApiShield],
  nitro: {
    storage: {
      shield: {
        driver: 'fs',
        base: '_testApiRootRuleShield',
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
    routes: ['/api'],
  },
})
