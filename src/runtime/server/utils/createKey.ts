import { createHash } from 'node:crypto'

type CreateKeyArgs = {
  ipAddress: string
  prefix?: string
  /** The request path the counter belongs to. Client-controlled. */
  path?: string
  /** The matched Route rule's path, so counters of different rules stay apart. */
  route?: string
  /** The configurable `storageKeyPrefix`, prepended to the whole key. */
  storageKeyPrefix?: string
}

/**
 * Turns the matched Route rule and the request path into one key segment.
 *
 * unstorage treats `/`, `\` and `:` as separators and collapses repeated ones,
 * so a raw path would decide the shape of the key: `/api/login/1.2.3.4` would
 * become a directory where client 1.2.3.4's counter belongs, and `/api//login`
 * would land on the `/api/login` counter. A hex hash has none of those
 * characters, has a fixed length, and is safe on case-insensitive file systems.
 * The rule's length goes first, so no rule and path pair can spell another.
 */
const counterId = (route: string, path: string): string =>
  createHash('sha256').update(`${route.length}:${route}${path}`).digest('hex').slice(0, 32)

const createKey = (options: CreateKeyArgs) => {
  const args = Object.assign({}, {
    prefix: 'ip',
  }, options)

  const sanitizedIP = args.ipAddress.replace(/:/g, '_')
  const prefix = `${args.storageKeyPrefix ?? ''}${args.prefix}`

  if (args.path !== undefined) {
    // One segment for path and IP: with the fs driver every `:` is a directory,
    // and cleanup removes files, never directories. `-` is in no sanitized IP.
    return `${prefix}:${counterId(args.route ?? '', args.path)}-${sanitizedIP}`
  }

  return `${prefix}:${sanitizedIP}`
}

export default createKey
