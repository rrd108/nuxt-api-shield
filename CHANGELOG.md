# Changelog

## v2.1.0

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v2.0.1...v2.1.0)

### 🚀 Enhancements

- Count atomically on Redis so instances cannot race past the limit ([4fd321d](https://github.com/rrd108/nuxt-api-shield/commit/4fd321d))

### 🩹 Fixes

- Serialize requests per counter so bursts cannot bypass the limit ([3fa830b](https://github.com/rrd108/nuxt-api-shield/commit/3fa830b))
- Expire counters and bans with storage TTLs ([da2491a](https://github.com/rrd108/nuxt-api-shield/commit/da2491a))
- Shield the exact /api path and reject a plain '/' Route rule ([63f068f](https://github.com/rrd108/nuxt-api-shield/commit/63f068f))
- Keep the later end time when writing a Ban ([9a1f313](https://github.com/rrd108/nuxt-api-shield/commit/9a1f313))
- Keep the log buffer bounded when the log directory cannot be created ([f85e35c](https://github.com/rrd108/nuxt-api-shield/commit/f85e35c))
- Stop path changes from resetting the rate-limit counter ([b486b94](https://github.com/rrd108/nuxt-api-shield/commit/b486b94))

### 💅 Refactors

- Route counter and ban storage through one store interface ([72609ed](https://github.com/rrd108/nuxt-api-shield/commit/72609ed))

### 📖 Documentation

- Move the v2.0.1 breaking-change notes into its changelog section ([f048231](https://github.com/rrd108/nuxt-api-shield/commit/f048231))

### ❤️ Contributors

- Rrd108 ([@rrd108](https://github.com/rrd108))

### ⚠️ Upgrade notes

- **Changing the request path no longer resets the counter** ([#199](https://github.com/rrd108/nuxt-api-shield/issues/199)). A string Route rule such as `'/api/auth'` used to give every path below it its own counter, so a client could send each request to a new path and never be limited. Now every path a rule matches shares one counter per IP, as wildcard rules already did. If your `routes` list has a prefix such as `'/api'` that covers several busy endpoints, its `max` now applies to all of them together: raise it, or add rules for the endpoints that need their own limit.
- **Global mode (no `routes`) caps path counters per IP.** Each path still has its own counter, but one IP gets at most `maxPathCounters` (new option, default `50`) of them per `limit.duration`. Requests to any further path share one overflow counter for that IP. Before, random paths (even ones with no handler) each got a fresh counter that started at 1, so they were never limited and every one wrote a new storage key. Set `maxPathCounters: 0` for a single counter per IP for the whole API.
- Counters stored before the upgrade for paths below a string Route rule are ignored, so those clients start a fresh window once. Without Redis TTLs, `shield:cleanIpData` removes them after `ipTTL`.

## v2.0.1

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v2.0.0...v2.0.1)

### 🩹 Fixes

- Match wildcard routes segment by segment in linear time ([a6d7c5c](https://github.com/rrd108/nuxt-api-shield/commit/a6d7c5c))
- Store each counter under a hash of its route and path ([20dff06](https://github.com/rrd108/nuxt-api-shield/commit/20dff06))
- Skip rate limiting when the client IP cannot be resolved ([750f7a9](https://github.com/rrd108/nuxt-api-shield/commit/750f7a9))
- Read X-Forwarded-For client entries that carry a port ([8b68eb7](https://github.com/rrd108/nuxt-api-shield/commit/8b68eb7))

#### ⚠️ Breaking Changes: stricter validation, new counter keys, no limits without a client IP

- A `*` that is only part of a segment, such as `/api/v*/login`, now stops the build. It never matched what it looked like.
- Counters stored before the upgrade (`ip:<path>:<ip>`) are ignored, so every client starts a fresh window once. `shield:cleanIpData` removes the old counters after `ipTTL`; with the `fs` driver, the empty subdirectories they leave under `ip/` can be deleted by hand. Bans (`ban:<ip>`) are kept.
- On the `bun` and `deno-server` presets, which give no client address, requests are no longer rate limited unless the client IP comes from a trusted proxy (`security.trustXForwardedFor`) or `event.context.clientAddress`. See [Requests without a client IP](README.md#requests-without-a-client-ip).
- `skipRoutes` with a wildcard now get the same build-time checks as `pattern: true` routes. Too broad Skip routes (such as `/**`) and ones not starting with `/` (such as `**/health`) stop the build with an error naming the route.

### ❤️ Contributors

- Rrd108 ([@rrd108](https://github.com/rrd108))

## v2.0.0

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v1.1.1...v2.0.0)

### 🚀 Enhancements

- Add configurable storageKeyPrefix for storage keys ([ced64e5](https://github.com/rrd108/nuxt-api-shield/commit/ced64e5))
- ⚠️  Resolve config in one place and support .config/nuxt-api-shield.ts ([91c9c0a](https://github.com/rrd108/nuxt-api-shield/commit/91c9c0a))

### 🩹 Fixes

- Create the GitHub release only after the tag is pushed ([6ea53b8](https://github.com/rrd108/nuxt-api-shield/commit/6ea53b8))
- Ignore trailing slashes in routes and skipRoutes ([3a1bec3](https://github.com/rrd108/nuxt-api-shield/commit/3a1bec3))

### 📖 Documentation

- Add agent skills configuration ([a66a8f4](https://github.com/rrd108/nuxt-api-shield/commit/a66a8f4))
- Restructure README around a quick start and an options reference ([d064ab9](https://github.com/rrd108/nuxt-api-shield/commit/d064ab9))
- Add a step-by-step guide for upgrading from v1 to v2 ([d2c0871](https://github.com/rrd108/nuxt-api-shield/commit/d2c0871))

### 🏡 Chore

- Publish releases with npm instead of yarn ([48fa138](https://github.com/rrd108/nuxt-api-shield/commit/48fa138))
- Add release script that picks the bump and checks npm access ([18ea95a](https://github.com/rrd108/nuxt-api-shield/commit/18ea95a))

#### ⚠️ Breaking Changes

- ⚠️  Resolve config in one place and support .config/nuxt-api-shield.ts ([91c9c0a](https://github.com/rrd108/nuxt-api-shield/commit/91c9c0a))

### ❤️ Contributors

- Rrd108 ([@rrd108](https://github.com/rrd108))

### ⚠️ Upgrade notes (v2)

Step-by-step migration: [Upgrading from v1](/README.md#upgrading-from-v1).

- **Node 22.12 or later is required** (or Node 24).
- **New: `.config/nuxt-api-shield.ts`** — options can live in a dedicated config file (`.config/nuxt-api-shield.ts` or `nuxt-api-shield.config.ts`), typed with `defineShieldConfig` from `nuxt-api-shield/config`. Precedence, highest first: `runtimeConfig.nuxtApiShield`, the `nuxtApiShield` key, the config file, the defaults.
- **`runtimeConfig.public.nuxtApiShield` is removed** — deprecated in v1.1.0, it now fails the build. Move it to `runtimeConfig.nuxtApiShield`, the `nuxtApiShield` key or the config file.
- **Arrays are no longer concatenated across sources** — if you set `routes` or `skipRoutes` in both `runtimeConfig.nuxtApiShield` and `nuxtApiShield`, only the `runtimeConfig` one is used now. Objects still merge key by key.
- **Invalid wildcard routes fail the build** — a `pattern: true` route that breaks the pattern rules (e.g. `/**`, `/api*`) used to be skipped silently at request time, leaving that route unprotected. The build now stops with an error naming the route.
- **Trailing slashes in `routes` and `skipRoutes` are ignored** — request paths are matched without a trailing slash, so a rule like `'/api/v2/'` or a skip route like `'/api/health/'` never matched anything and left those routes unprotected (or not skipped). They are now treated as `'/api/v2'` and `'/api/health'`.
- **`ModuleOptions` fields are all optional** — and the resolved, fully-defaulted shape is exported as `ResolvedShieldConfig` (what `useRuntimeConfig().nuxtApiShield` holds).

## v1.1.1

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v1.1.0...v1.1.1)

### 🩹 Fixes

- Stop bundling nitropack types into dist/module.d.mts ([bb5cb8b](https://github.com/rrd108/nuxt-api-shield/commit/bb5cb8b))

### 🏡 Chore

- Stop tracking .npmrc ([120e945](https://github.com/rrd108/nuxt-api-shield/commit/120e945))

### ❤️ Contributors

- Rrd108 ([@rrd108](https://github.com/rrd108))

## v1.1.0

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v1.0.0...v1.1.0)

### 🚀 Enhancements

- **security:** Add trustedProxyHops and read X-Forwarded-For from the right ([33b2358](https://github.com/rrd108/nuxt-api-shield/commit/33b2358))

### 🩹 Fixes

- Match on the decoded request path to stop encoded-path bypass ([0d1b03e](https://github.com/rrd108/nuxt-api-shield/commit/0d1b03e))
- Keep module options out of the public runtime config ([565876a](https://github.com/rrd108/nuxt-api-shield/commit/565876a))

### 📖 Documentation

- Shape unreleased changelog notes for the changelogen release ([d67c3de](https://github.com/rrd108/nuxt-api-shield/commit/d67c3de))

### 🏡 Chore

- Fix eslint errors ([a3ac880](https://github.com/rrd108/nuxt-api-shield/commit/a3ac880))

### ❤️ Contributors

- Rrd108 ([@rrd108](https://github.com/rrd108))

### ⚠️ Upgrade notes

- **Config moved to the private runtime config** — the module options were stored in `runtimeConfig.public.nuxtApiShield`, which Nuxt serializes into every HTML page, exposing limits, `skipRoutes` and the log path. They now live in the server-only `runtimeConfig.nuxtApiShield`. Read them with `useRuntimeConfig().nuxtApiShield` in custom tasks, and rename runtime env overrides from `NUXT_PUBLIC_NUXT_API_SHIELD_*` to `NUXT_NUXT_API_SHIELD_*`. A `runtimeConfig.public.nuxtApiShield` block in `nuxt.config` is still merged in, with a deprecation warning.
- **`X-Forwarded-For` is read from the right** — with `trustXForwardedFor: true` the module used the **leftmost** entry, which the client controls behind most proxies, so attackers could rotate it to bypass limits or spoof someone else's IP into a ban (and into the fail2ban log). The client IP is now read `security.trustedProxyHops` entries from the right (default `1`). If you run two or more proxies that append to the header, set `trustedProxyHops` accordingly.

### 🔒 Security

- **Percent-encoded paths no longer bypass the shield** — the middleware matched on the raw URL while the router decodes it, so `/%61pi/login` or `/api/logi%6E` reached `/api/login` with no rate limit and even while the IP was banned. The shield now uses the same decoded path as the router and ignores trailing slashes.
- **Only valid IP addresses are used as the client IP** — invalid `X-Forwarded-For` values fall back to the socket address, so header contents never reach storage keys or the fail2ban log (fail2ban's `<HOST>` would otherwise resolve hostnames and ban their addresses).

## v1.0.0

### Breaking: `security.trustXForwardedFor` now defaults to `false`

Previously `true`, which allowed IP spoofing on directly internet-facing apps. If behind a trusted proxy, explicitly set `security: { trustXForwardedFor: true }`.

### 🚀 Features

- **delayOnBan** — 1-second delay before 429 when user is banned (was documented but not implemented)
- **Standard rate-limit headers** — `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` on all responses
- **JSON 429 response body** — Returns `{ error, retryAfter }` instead of plain text for easier client handling
- **`skipRoutes` option** — exempt paths from rate limiting without listing every protected route
- **Fail2ban export format** — `log.fail2ban` writes ban events in fail2ban-compatible format for firewall-level blocking
- Cache route match result to avoid duplicate `findBestMatchingRoute()` calls

### 🩹 Fixes

- Default `trustXForwardedFor` to `false` (security hardening)
- Prefix matching respects path segment boundaries (`/api/v3` no longer matches `/api/v3-secret`)
- IPv6 compatibility — sanitize colons in storage keys (`2001:db8::1` → `2001_db8__1`) for `fs` driver
- Warn at build time if `nitro.storage.shield` is missing
- Server middleware: explicit `h3` / `nitropack/runtime` imports ([#156](https://github.com/rrd108/nuxt-api-shield/issues/156))
- Remove stray debug `console.log` from shield middleware
- Playground scheduled tasks use correct names (`shield:cleanBans`, `shield:cleanIpData`)
- Empty client plugin removed (no-op registration)

### ⚡ Performance

- **Log buffering** — batch shield log writes in memory, flush every 5s; fire-and-forget (no `await` on hot path)
- Reduce test ban duration 10s→4s, cutting CI time by ~13s

### 📖 Documentation

- **Production Deployment** section — Redis vs memory/fs tradeoffs
- **Fail2ban Integration** section — full setup guide with filter and jail config
- README defaults aligned with module defaults
- Per-route `ban` override documented (was misleadingly marked as global-only)

## v0.10.2

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.10.1...v0.10.2)

### 💅 Refactors

- Improve type safety for Nitro configuration and tests ([c9b8436](https://github.com/rrd108/nuxt-api-shield/commit/c9b8436))
- Server middleware: explicit `h3` / `nitropack/runtime` imports so `defineEventHandler` and related APIs resolve when the module is built from `node_modules` ([#156](https://github.com/rrd108/nuxt-api-shield/issues/156))
- Remove stray debug `console.log` from shield middleware

### 📖 Documentation

- Update documentation for bundled cleanup tasks ([00efea0](https://github.com/rrd108/nuxt-api-shield/commit/00efea0))
- Fix v0.10.1 changelog compare link after removing stray v0.11.0 tag ([ccbaaf2](https://github.com/rrd108/nuxt-api-shield/commit/ccbaaf2))

## v0.10.1

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.10.0...v0.10.1)

## v0.10.0

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.9.2...v0.10.0)

### 🩹 Fixes

- Correctly configures build process ([87d775a](https://github.com/rrd108/nuxt-api-shield/commit/87d775a))

### ❤️ Contributors

- Rrd108 ([@rrd108](https://github.com/rrd108))

## v0.9.2

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.9.1...v0.9.2)

### 🩹 Fixes

- Resolves type export issue and improves build ([8b524a3](https://github.com/rrd108/nuxt-api-shield/commit/8b524a3))
- Linter errors ([b8b0cd5](https://github.com/rrd108/nuxt-api-shield/commit/b8b0cd5))

### ❤️ Contributors

- Rrd108 ([@rrd108](https://github.com/rrd108))

## v0.9.1

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.9.0...v0.9.1)

### 🩹 Fixes

- **deps:** Update nuxtjs monorepo to v4 ([50a0b73](https://github.com/rrd108/nuxt-api-shield/commit/50a0b73))
- Exposes RateLimit type and improves documentation ([13915b9](https://github.com/rrd108/nuxt-api-shield/commit/13915b9))
- Updates imports and adds export ([bb4ce30](https://github.com/rrd108/nuxt-api-shield/commit/bb4ce30))

### ❤️ Contributors

- Rrd108 ([@rrd108](https://github.com/rrd108))

## v0.8.5

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.8.4...v0.8.5)

### 🏡 Chore

- **release:** V0.8.4 ([b89f514](https://github.com/rrd108/nuxt-api-shield/commit/b89f514))

### ❤️ Contributors

- Rrd108 ([@rrd108](https://github.com/rrd108))

## v0.8.4

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.8.3...v0.8.4)

## v0.8.3

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.8.2...v0.8.3)

### 🚀 Enhancements

- Implement fixes and improvements from security audit (v2) ([6238f4e](https://github.com/rrd108/nuxt-api-shield/commit/6238f4e))

### 🩹 Fixes

- **deps:** Update nuxtjs monorepo to v3.18.0 ([250a3d0](https://github.com/rrd108/nuxt-api-shield/commit/250a3d0))
- Remove AI crap ([f901e1d](https://github.com/rrd108/nuxt-api-shield/commit/f901e1d))
- Failing test ([01f3ecf](https://github.com/rrd108/nuxt-api-shield/commit/01f3ecf))
- **deps:** Update nuxtjs monorepo to v3.18.1 ([17cd36d](https://github.com/rrd108/nuxt-api-shield/commit/17cd36d))

### 🏡 Chore

- Fix linting errors ([6f8b0d3](https://github.com/rrd108/nuxt-api-shield/commit/6f8b0d3))
- Fix formatting ([647d565](https://github.com/rrd108/nuxt-api-shield/commit/647d565))
- Add lint back ([f7e53d6](https://github.com/rrd108/nuxt-api-shield/commit/f7e53d6))

### ❤️ Contributors

- Rrd108 ([@rrd108](https://github.com/rrd108))

## v0.8.2

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.8.1...v0.8.2)

### 🏡 Chore

- **release:** V0.8.1 ([38f61f5](https://github.com/rrd108/nuxt-api-shield/commit/38f61f5))

### ❤️ Contributors

- Rrd108 ([@rrd108](http://github.com/rrd108))

## v0.8.1

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.8.0...v0.8.1)

### 🩹 Fixes

- **deps:** Update nuxtjs monorepo to v3.14.159 ([bafc40b](https://github.com/rrd108/nuxt-api-shield/commit/bafc40b))
- **deps:** Update nuxtjs monorepo to v3.14.1592 ([576f866](https://github.com/rrd108/nuxt-api-shield/commit/576f866))
- Improve rate limiting logic closes #77 ([#77](https://github.com/rrd108/nuxt-api-shield/issues/77))

### 📖 Documentation

- Update README to clarify ban behavior and response handling for rate limits ([b435cba](https://github.com/rrd108/nuxt-api-shield/commit/b435cba))

### 🏡 Chore

- Add nuxi dependency and update tsconfig options ([a95dca3](https://github.com/rrd108/nuxt-api-shield/commit/a95dca3))

### ✅ Tests

- Adjust wait time for ban expiration in rate limit tests ([f87cd12](https://github.com/rrd108/nuxt-api-shield/commit/f87cd12))

### ❤️ Contributors

- Rrd ([@rrd108](https://github.com/rrd108))

## v0.7.1

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.7.0...v0.7.1)

### 🩹 Fixes

- **deps:** Update nuxtjs monorepo to v3.13.2 ([95197ee](https://github.com/rrd108/nuxt-api-shield/commit/95197ee))

## v0.6.10

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.6.8...v0.6.10)

### 🏡 Chore

- **release:** V0.6.8 ([52326ce](https://github.com/rrd108/nuxt-api-shield/commit/52326ce))
- **release:** V0.6.9 ([17f53f3](https://github.com/rrd108/nuxt-api-shield/commit/17f53f3))

### ❤️ Contributors

- Rrd108 ([@rrd108](http://github.com/rrd108))

## v0.6.9

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.6.8...v0.6.9)

### 🏡 Chore

- **release:** V0.6.8 ([52326ce](https://github.com/rrd108/nuxt-api-shield/commit/52326ce))

### ❤️ Contributors

- Rrd108 ([@rrd108](http://github.com/rrd108))

## v0.6.8

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.6.7...v0.6.8)

## v0.6.7

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.6.6...v0.6.7)

## v0.6.6

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.6.0...v0.6.6)

### 🚀 Enhancements

- Expose RateLimit type ([536c73e](https://github.com/rrd108/nuxt-api-shield/commit/536c73e))

### 🏡 Chore

- Remove unused import ([17f40fe](https://github.com/rrd108/nuxt-api-shield/commit/17f40fe))
- **release:** V0.6.1 ([3641e5b](https://github.com/rrd108/nuxt-api-shield/commit/3641e5b))
- **release:** V0.6.3 ([0f05e4c](https://github.com/rrd108/nuxt-api-shield/commit/0f05e4c))
- **release:** V0.6.5 ([505e1fd](https://github.com/rrd108/nuxt-api-shield/commit/505e1fd))

### ❤️ Contributors

- Rrd108 <rrd@webmania.cc>

## v0.6.5

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.6.4...v0.6.5)

## v0.6.3

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.6.2...v0.6.3)

## v0.6.1

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.6.0...v0.6.1)

### 🚀 Enhancements

- Expose RateLimit type ([536c73e](https://github.com/rrd108/nuxt-api-shield/commit/536c73e))

### 🏡 Chore

- Remove unused import ([17f40fe](https://github.com/rrd108/nuxt-api-shield/commit/17f40fe))

### ❤️ Contributors

- Rrd108 <rrd@webmania.cc>

## v0.5.1

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.4.2...v0.5.1)

### 🏡 Chore

- Comments removed ([39f3025](https://github.com/rrd108/nuxt-api-shield/commit/39f3025))

### ❤️ Contributors

- Rrd108 <rrd@webmania.cc>

## v0.4.2

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.4.1...v0.4.2)

### 🏡 Chore

- **release:** V0.4.1 ([656f5d6](https://github.com/rrd108/nuxt-api-shield/commit/656f5d6))

### ❤️ Contributors

- Rrd108 <rrd@webmania.cc>

## v0.4.1

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.4.0...v0.4.1)

## v0.3.1

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.3.0...v0.3.1)

### 🚀 Enhancements

- Add optional retry-after header fix #4 ([#4](https://github.com/rrd108/nuxt-api-shield/issues/4))

### 🏡 Chore

- Comment added ([b5ed91a](https://github.com/rrd108/nuxt-api-shield/commit/b5ed91a))

### ✅ Tests

- Change test to pass for custom error message ([a13b631](https://github.com/rrd108/nuxt-api-shield/commit/a13b631))
- Fix error throwing problems ([9538b42](https://github.com/rrd108/nuxt-api-shield/commit/9538b42))

### ❤️ Contributors

- Rrd108 <rrd@webmania.cc>

## v0.3.0

[compare changes](https://github.com/rrd108/nuxt-api-shield/compare/v0.2.0...v0.2.1)

### 🚀 Enhancements

- Implements auto cleanup fix #3 ([#3](https://github.com/rrd108/nuxt-api-shield/issues/3))

### 🏡 Chore

- Fix package description and link ([7d5ebff](https://github.com/rrd108/nuxt-api-shield/commit/7d5ebff))

### ❤️ Contributors

- Rrd108 <rrd@webmania.cc>

## v0.2.0

[compare changes](https://github.com/your-org/nuxt-api-shield/compare/v0.1.0...v0.1.1)

### 🚀 Enhancements

- Delay on ban implemented fix #1 ([#1](https://github.com/your-org/nuxt-api-shield/issues/1))

### 🏡 Chore

- New keywords added ([3327645](https://github.com/your-org/nuxt-api-shield/commit/3327645))
- Ignore .shield ([d17878b](https://github.com/your-org/nuxt-api-shield/commit/d17878b))
- Add comments ([9fc0ce9](https://github.com/your-org/nuxt-api-shield/commit/9fc0ce9))

### ✅ Tests

- Increase timeout to test ban time ([b7bfefd](https://github.com/your-org/nuxt-api-shield/commit/b7bfefd))

### ❤️ Contributors

- Rrd108 <rrd@webmania.cc>

## v0.0.2

### 🚀 Enhancements

- Rate limiting implemented ([04b9ea7](https://github.com/your-org/nuxt-api-shield/commit/04b9ea7))
- Nitro settings added to example ([34febf7](https://github.com/your-org/nuxt-api-shield/commit/34febf7))

### 🩹 Fixes

- README contains all info ([3d0d979](https://github.com/your-org/nuxt-api-shield/commit/3d0d979))

### 🏡 Chore

- Keywords added ([a0ada9b](https://github.com/your-org/nuxt-api-shield/commit/a0ada9b))
- Use yarn for release ([dccd1aa](https://github.com/your-org/nuxt-api-shield/commit/dccd1aa))
- Endpoint renamed ([2ad82b0](https://github.com/your-org/nuxt-api-shield/commit/2ad82b0))
- Config order changed ([1343731](https://github.com/your-org/nuxt-api-shield/commit/1343731))
- Unused paramterer removed ([2e99f94](https://github.com/your-org/nuxt-api-shield/commit/2e99f94))

### ❤️ Contributors

- Rrd108 <rrd@webmania.cc>
