import { afterEach, describe, it, expect, vi } from 'vitest'
import type { H3Event } from 'h3'
import {
  getClientIP,
  parseForwardedEntry,
  pickForwardedIP,
  resolveClientIP,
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

  it('drops a port on the chosen entry', () => {
    expect(pickForwardedIP('6.6.6.6, 203.0.113.7:4321', 1)).toBe('203.0.113.7')
    expect(pickForwardedIP('6.6.6.6, [2001:db8::1]:4321', 1)).toBe('2001:db8::1')
  })
})

describe('parseForwardedEntry', () => {
  it('accepts an IP with or without a port and returns the bare IP', () => {
    expect(parseForwardedEntry('1.2.3.4')).toBe('1.2.3.4')
    expect(parseForwardedEntry('1.2.3.4:5678')).toBe('1.2.3.4')
    expect(parseForwardedEntry('2001:db8::1')).toBe('2001:db8::1')
    expect(parseForwardedEntry('[2001:db8::1]')).toBe('2001:db8::1')
    expect(parseForwardedEntry('[2001:db8::1]:5678')).toBe('2001:db8::1')
    expect(parseForwardedEntry('[::ffff:1.2.3.4]:80')).toBe('::ffff:1.2.3.4')
  })

  it('never splits a bare IPv6 address at its last colon', () => {
    expect(parseForwardedEntry('2001:db8::1:5678')).toBe('2001:db8::1:5678')
  })

  it('rejects malformed entries', () => {
    for (const entry of [
      '1.2.3.4:',
      '1.2.3.4:x',
      '1.2.3.4:123456',
      '999.2.3.4:80',
      '[1.2.3.4]:80',
      '[::1',
      '::1]:80',
      '[::1]:',
      '[fe80::1%eth0]:80',
      'evil.example.com:80',
      '',
      undefined,
    ]) {
      expect(parseForwardedEntry(entry), String(entry)).toBeUndefined()
    }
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

describe('resolveClientIP with trustXForwardedFor', () => {
  const trust = { trustXForwardedFor: true, trustedProxyHops: 1 }
  const behindProxy = (headers: Record<string, string> = {}) =>
    ({ context: {}, node: { req: { headers, socket: { remoteAddress: '10.0.0.2' } } } }) as unknown as H3Event

  it('reads a client entry written with a port', () => {
    expect(resolveClientIP(behindProxy({ 'x-forwarded-for': '1.2.3.4:5678' }), trust)).toEqual({ ip: '1.2.3.4' })
    expect(resolveClientIP(behindProxy({ 'x-forwarded-for': '[2001:db8::1]:5678' }), trust)).toEqual({ ip: '2001:db8::1' })
  })

  it('does not fall back to the proxy address when the header has no usable entry', () => {
    for (const header of ['garbage', '1.2.3.4:x', ' , ']) {
      expect(resolveClientIP(behindProxy({ 'x-forwarded-for': header }), trust))
        .toEqual({ ip: undefined, reason: 'unusable-forwarded-for' })
    }
    // fewer entries than trusted hops
    expect(resolveClientIP(behindProxy({ 'x-forwarded-for': '1.2.3.4' }), { ...trust, trustedProxyHops: 2 }))
      .toEqual({ ip: undefined, reason: 'unusable-forwarded-for' })
  })

  it('uses the connection address when the header is not sent', () => {
    expect(resolveClientIP(behindProxy(), trust)).toEqual({ ip: '10.0.0.2' })
  })

  it('ignores the header when it is not trusted', () => {
    expect(resolveClientIP(behindProxy({ 'x-forwarded-for': 'garbage' }))).toEqual({ ip: '10.0.0.2' })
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

  it('warns once about an unusable X-Forwarded-For, separately from a missing address', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    warnUnresolvedIP('unusable-forwarded-for')
    warnUnresolvedIP('unusable-forwarded-for')
    warnUnresolvedIP('no-address')

    expect(warn).toHaveBeenCalledTimes(2)
    expect(warn.mock.calls[0]?.[0]).toContain('trustedProxyHops')
    expect(warn.mock.calls[0]?.[0]).toContain('[2001:db8::1]:5678')
  })
})
