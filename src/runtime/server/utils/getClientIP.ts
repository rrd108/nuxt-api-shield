import { isIP } from 'node:net'
import type { H3Event } from 'h3'
import { UNKNOWN_IP } from './constants'

export type ClientIPOptions = {
  trustXForwardedFor?: boolean
  trustedProxyHops?: number
}

/**
 * Why no client IP was found:
 * - `no-address`: the request carries no address at all (internal SSR calls,
 *   the bun and deno-server presets).
 * - `unusable-forwarded-for`: X-Forwarded-For is trusted and present, but the
 *   chosen entry is not an IP address. Falling back to the socket here would
 *   count every visitor as the proxy.
 */
export type UnresolvedReason = 'no-address' | 'unusable-forwarded-for'

export type ResolvedClientIP
  = | { ip: string, reason?: undefined }
    | { ip: undefined, reason: UnresolvedReason }

const validIP = (value: string | undefined): string | undefined => {
  const ip = value?.trim()
  return ip && isIP(ip) ? ip : undefined
}

// Anchored and without nested quantifiers, so matching stays linear.
const BRACKETED_WITH_PORT = /^\[([0-9A-F:.]+)\](?::\d{1,5})?$/i
const IPV4_WITH_PORT = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/

/**
 * Read one X-Forwarded-For entry as an IP address, dropping a port if the
 * proxy wrote one (Azure Application Gateway always does, an AWS ALB does with
 * client port preservation on). Accepts `1.2.3.4`, `2001:db8::1`,
 * `1.2.3.4:5678`, `[2001:db8::1]` and `[2001:db8::1]:5678`; returns only the
 * bare address.
 */
export const parseForwardedEntry = (entry: string | undefined): string | undefined => {
  const value = entry?.trim()
  if (!value) return undefined
  // First, as is: `2001:db8::1:5678` is itself a valid IPv6 address, so a
  // bare address must never be split at its last colon.
  if (isIP(value)) return value

  const bracketed = BRACKETED_WITH_PORT.exec(value)
  if (bracketed && isIP(bracketed[1]!) === 6) return bracketed[1]

  const withPort = IPV4_WITH_PORT.exec(value)
  if (withPort && isIP(withPort[1]!) === 4) return withPort[1]

  return undefined
}

/**
 * Pick the client IP from X-Forwarded-For, counting `hops` entries from the right.
 *
 * Proxies append the address they received the request from, so only the
 * rightmost entries are written by infrastructure you control. The leftmost
 * entry is whatever the client sent and must not be trusted. With one proxy in
 * front of the app (hops = 1) the client IP is the last entry; with two proxies
 * (e.g. CDN -> nginx -> app) it is the second-to-last, and so on.
 */
export const pickForwardedIP = (header: string | undefined, hops: number): string | undefined => {
  if (!header) return undefined
  const entries = header.split(',').map(entry => entry.trim()).filter(Boolean)
  const index = entries.length - Math.max(1, Math.floor(hops))
  if (index < 0) return undefined
  return parseForwardedEntry(entries[index])
}

/**
 * Resolve the client IP for rate limiting, or say why there is none.
 *
 * Only returns syntactically valid IP addresses, so attacker-controlled header
 * values can never reach storage keys or the fail2ban log. Uses the socket
 * address when X-Forwarded-For is not trusted or not sent. When it is trusted
 * and sent but unusable, there is no IP: the socket address would be the
 * proxy's, shared by every visitor.
 */
export const resolveClientIP = (event: H3Event, options: ClientIPOptions = {}): ResolvedClientIP => {
  const contextIP = validIP(event.context.clientAddress)
  if (contextIP) return { ip: contextIP }

  if (options.trustXForwardedFor) {
    const raw = event.node.req.headers['x-forwarded-for']
    const header = Array.isArray(raw) ? raw.join(',') : raw
    if (header?.trim()) {
      const forwarded = pickForwardedIP(header, options.trustedProxyHops ?? 1)
      return forwarded ? { ip: forwarded } : { ip: undefined, reason: 'unusable-forwarded-for' }
    }
  }

  const socketIP = validIP(event.node.req.socket?.remoteAddress)
  return socketIP ? { ip: socketIP } : { ip: undefined, reason: 'no-address' }
}

/** Like resolveClientIP, but returns the `unKnownIP` placeholder when there is no IP. */
export const getClientIP = (event: H3Event, options: ClientIPOptions = {}): string =>
  resolveClientIP(event, options).ip ?? UNKNOWN_IP

const WARNINGS: Record<UnresolvedReason, string> = {
  'no-address':
    '[nuxt-api-shield] A request reached the shield without a client IP, so it was not rate limited. '
    + 'This happens for internal calls made during server-side rendering ($fetch or useFetch), '
    + 'and for every request on server presets that give no client address, such as bun and deno-server. '
    + 'To limit them, set event.context.clientAddress in a Nitro middleware or plugin, '
    + 'or run behind a proxy you trust and turn on security.trustXForwardedFor. '
    + 'This warning is shown once per process.',
  'unusable-forwarded-for':
    '[nuxt-api-shield] security.trustXForwardedFor is on, but a request had an X-Forwarded-For header '
    + 'with no usable client entry, so it was not rate limited. '
    + 'Either security.trustedProxyHops is higher than the number of entries your proxies add, '
    + 'or a proxy writes the client in a form the shield does not read '
    + '(accepted: 1.2.3.4, 2001:db8::1, 1.2.3.4:5678, [2001:db8::1]:5678). '
    + 'The shield does not fall back to the connection address here, because that is your proxy, '
    + 'shared by every visitor. This warning is shown once per process.',
}

const warned = new Set<UnresolvedReason>()

/**
 * Log once per process and reason that a request reached the shield without
 * a client IP.
 *
 * Such requests are not rate limited: counting them under one shared
 * placeholder, or under the proxy's address, would let a single client get
 * everyone banned. The header value is never logged: it may be forged.
 */
export const warnUnresolvedIP = (reason: UnresolvedReason = 'no-address'): void => {
  if (warned.has(reason)) return
  warned.add(reason)
  console.warn(WARNINGS[reason])
}

/** For tests only: show the warnings again on the next unresolved request. */
export const resetUnresolvedIPWarning = (): void => {
  warned.clear()
}
