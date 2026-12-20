import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createShieldLogger } from '../src/runtime/server/utils/shieldLog'

const limit = { max: 2, duration: 60, ban: 3600 }

describe('shield logger', () => {
  let dir: string
  /** A log path whose directory cannot be created: its parent is a file. */
  let uncreatable: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'shield-log-'))
    await writeFile(join(dir, 'not-a-dir'), '')
    uncreatable = join(dir, 'not-a-dir', 'logs')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    await rm(dir, { recursive: true, force: true })
  })

  it('keeps no lines while the log directory cannot be created, and says so once', async () => {
    const logger = createShieldLogger({ maxLines: 10 })
    const logConfig = { path: uncreatable, attempts: 0, fail2ban: true }

    for (let i = 0; i < 1000; i++) {
      await logger.logBan('203.0.113.7', `http://localhost/api/login?i=${i}`, limit, logConfig)
    }

    expect(logger.pendingLines()).toBe(0)
    expect(console.error).toHaveBeenCalledTimes(1)
  })

  it('keeps at most maxLines between two writes, and reports the dropped ones in one warning', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    const logger = createShieldLogger({ maxLines: 10 })
    const logPath = join(dir, 'logs')
    const logConfig = { path: logPath, attempts: 0, fail2ban: true }

    for (let i = 0; i < 1000; i++) {
      await logger.logBan('203.0.113.7', `http://localhost/api/login?i=${i}`, limit, logConfig)
      expect(logger.pendingLines()).toBeLessThanOrEqual(10)
    }

    await vi.advanceTimersByTimeAsync(5000)
    const [file] = await readdir(logPath)
    const lines = (await readFile(join(logPath, file!), 'utf8')).trim().split('\n')
    // The first 10 are kept, the later ones dropped
    expect(lines).toHaveLength(10)
    expect(lines[9]).toContain('?i=9 ')
    expect(console.warn).toHaveBeenCalledTimes(1)
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('990'))
  })

  it('tries to create the log directory again once retryDelay has passed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000_000)
    const logger = createShieldLogger({ maxLines: 10, retryDelay: 30_000 })
    const logConfig = { path: uncreatable, attempts: 0, fail2ban: true }

    await logger.logBan('203.0.113.7', 'http://localhost/api/login', limit, logConfig)
    // The path can be created from now on
    await rm(join(dir, 'not-a-dir'))

    vi.setSystemTime(1_029_999)
    await logger.logBan('203.0.113.7', 'http://localhost/api/login', limit, logConfig)
    expect(logger.pendingLines()).toBe(0)

    vi.setSystemTime(1_030_000)
    await logger.logBan('203.0.113.7', 'http://localhost/api/login', limit, logConfig)
    expect(logger.pendingLines()).toBe(1)
    expect(await readdir(uncreatable)).toEqual([])
  })
})
