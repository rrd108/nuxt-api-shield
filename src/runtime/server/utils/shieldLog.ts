import { appendFile, mkdir } from 'node:fs/promises'
import type { RateLimit } from '../types/RateLimit'
import type { LogEntry } from '../types/LogEntry'
import type { LimitConfiguration } from '../../../type'

const formatLogLine = (req: RateLimit, requestIP: string, url: string): string => {
  return `${requestIP} - (${req.count}) - ${new Date(req.time).toISOString()} - ${url}\n`
}

const formatFail2banLine = (requestIP: string, url: string, limit: LimitConfiguration): string => {
  const now = new Date()
  const timestamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')},${String(now.getMilliseconds()).padStart(3, '0')}`
  return `${timestamp} nuxt-api-shield ban ${requestIP} — ${url} exceeded limit (${limit.max} requests in ${limit.duration}s)\n`
}

const getLogFilename = (): string => {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '')
  return `shield-${date}.log`
}

/** How often (ms) buffered lines are appended to the log file. */
const FLUSH_INTERVAL = 5000
const DEFAULT_MAX_LINES = 10_000
const DEFAULT_RETRY_DELAY = 60_000

export type ShieldLoggerOptions = {
  /** The most lines kept in memory between two writes to the log file. */
  maxLines?: number
  /** How long (ms) to wait before trying again to create a log directory that could not be created. */
  retryDelay?: number
}

export type ShieldLogger = {
  /** Log a counted request, once its count reaches `log.attempts`. */
  log: (req: RateLimit, requestIP: string, url: string, logConfig?: LogEntry) => Promise<void>
  /** Log a Ban in the fail2ban format, when `log.fail2ban` is on. */
  logBan: (requestIP: string, url: string, limit: LimitConfiguration, logConfig?: LogEntry) => Promise<void>
  /** How many lines wait in memory to be written. */
  pendingLines: () => number
}

/**
 * Lines are kept in memory and appended to the day's log file every 5 s, at
 * most `maxLines` of them: later ones are dropped and counted in one warning.
 * Nothing is kept while the log directory does not exist, so a directory that
 * cannot be created (no permission, read-only file system) costs no memory.
 */
export const createShieldLogger = (options: ShieldLoggerOptions = {}): ShieldLogger => {
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES
  const retryDelay = options.retryDelay ?? DEFAULT_RETRY_DELAY

  const buffer: string[] = []
  let flushTimer: ReturnType<typeof setInterval> | null = null
  let logPathPrefix = ''
  // Set only once the directory exists
  let dirReady = false
  // While a mkdir runs, every caller waits for that one
  let creatingDir: Promise<boolean> | null = null
  // No new mkdir before this time (ms), after one failed
  let nextDirAttempt = 0
  let dirErrorReported = false
  // Lines dropped since the last write because the buffer was full
  let dropped = 0
  // A write that hangs (say, on a stalled network file system) must not let
  // the timer start more writes, each holding a full buffer of lines
  let flushing = false

  const flush = async () => {
    if (dropped > 0) {
      console.warn(`[nuxt-api-shield] Dropped ${dropped} log line(s): more than ${maxLines} arrived between two writes to the log file.`)
      dropped = 0
    }
    if (flushing || buffer.length === 0 || !logPathPrefix) return
    flushing = true
    const lines = buffer.splice(0)
    try {
      await appendFile(`${logPathPrefix}/${getLogFilename()}`, lines.join(''))
    }
    catch (error: unknown) {
      console.error('[nuxt-api-shield] Failed to write log:', error)
    }
    finally {
      flushing = false
    }
  }

  const createDir = async (path: string): Promise<boolean> => {
    try {
      await mkdir(path, { recursive: true })
    }
    catch (error: unknown) {
      nextDirAttempt = Date.now() + retryDelay
      if (!dirErrorReported) {
        dirErrorReported = true
        console.error(`[nuxt-api-shield] Failed to create log directory, so nothing is logged. Trying again every ${Math.round(retryDelay / 1000)}s:`, error)
      }
      return false
    }
    dirReady = true
    logPathPrefix = path
    if (!flushTimer) {
      flushTimer = setInterval(flush, FLUSH_INTERVAL)
      flushTimer.unref?.()
    }
    return true
  }

  const ensureDir = async (path: string): Promise<boolean> => {
    if (dirReady) return true
    if (creatingDir) return creatingDir
    if (Date.now() < nextDirAttempt) return false
    creatingDir = createDir(path).finally(() => {
      creatingDir = null
    })
    return creatingDir
  }

  // formatLine runs only when the line is kept
  const write = async (logConfig: LogEntry, formatLine: () => string) => {
    if (!(await ensureDir(logConfig.path))) return
    if (buffer.length >= maxLines) {
      dropped++
      return
    }
    buffer.push(formatLine())
  }

  return {
    async log(req, requestIP, url, logConfig) {
      if (!logConfig?.path || !logConfig?.attempts || req.count < logConfig.attempts) {
        return
      }
      await write(logConfig, () => formatLogLine(req, requestIP, url))
    },

    async logBan(requestIP, url, limit, logConfig) {
      if (!logConfig?.path || !logConfig?.fail2ban) {
        return
      }
      await write(logConfig, () => formatFail2banLine(requestIP, url, limit))
    },

    pendingLines() {
      return buffer.length
    },
  }
}

// One logger per process, shared by all requests
const logger = createShieldLogger()

export const shieldLogBan = logger.logBan
export default logger.log
