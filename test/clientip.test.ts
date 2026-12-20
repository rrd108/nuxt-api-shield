import { afterEach, describe, it, expect, vi } from 'vitest'
import type { H3Event } from 'h3'
import {
  getClientIP,
  pickForwardedIP,
  resetUnresolvedIPWarning,
  warnUnresolvedIP,
} from '../src/runtime/server/utils/getClientIP'

// The parts of an event getClientIP reads, as Nitro's internal fetch and the
// Bun and Deno presets build it: no context address, no socket address.
const eventWithoutAddress = (headers: Record<string, string> = {}) =>
  ({ context: {}, node: { req: { headers, socket: {} } } }) as unknown as H3Event

describe('pickForwardedIP', () => {
  it('ignores the client-supplied leftmost entry behind one proxy', () => {
    expect(pickForwardedIP('6.6.6.6, 203.0.113.7', 1)).toBe('203.0.113.7')
  })

  it('counts hops from the right', () => {
    expect(pickForwardedIP('6.6.6.6, 203.0.113.7, 10.0.0.2', 2)).toBe('203.0.113.7')
  })

  it('returns undefined when there are fewer entries than hops', () => {
    expect(pickForwardedIP('203.0.113.7', 2)).toBeUndefined()
  })

  it('accepts IPv6 addresses', () => {
    expect(pickForwardedIP('2001:db8::1', 1)).toBe('2001:db8::1')
  })

  it('rejects values that are not IP addresses', () => {
    expect(pickForwardedIP('evil.example.com', 1)).toBeUndefined()
    expect(pickForwardedIP('1.2.3.4 extra', 1)).toBeUndefined()
    expect(pickForwardedIP('..', 1)).toBeUndefined()
    expect(pickForwardedIP('', 1)).toBeUndefined()
    expect(pickForwardedIP(undefined, 1)).toBeUndefined()
  })

  it('treats hops below 1 as 1', () => {
    expect(pickForwardedIP('6.6.6.6, 203.0.113.7', 0)).toBe('203.0.113.7')
  })
})

describe('getClientIP', () => {
  it('returns the placeholder when the request has no address', () => {
    expect(getClientIP(eventWithoutAddress())).toBe('unKnownIP')
  })

  it('uses event.context.clientAddress when set', () => {
    const event = eventWithoutAddress()
    event.context.clientAddress = '203.0.113.7'
    expect(getClientIP(event)).toBe('203.0.113.7')
  })
})

describe('warnUnresolvedIP', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    resetUnresolvedIPWarning()
  })

  it('warns once per process and names the fix', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    warnUnresolvedIP()
    warnUnresolvedIP()

    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toContain('event.context.clientAddress')
    expect(warn.mock.calls[0]?.[0]).toContain('trustXForwardedFor')
  })
})
