import type { IncomingMessage } from 'node:http'
import { describe, expect, it } from 'vitest'
import { mutationAllowed, requestAllowed } from '../src/host/request-authority.js'

interface RequestOptions {
  readonly remoteAddress?: string
  readonly host?: string
  readonly origin?: string
  readonly secFetchSite?: string
}

function request(options: RequestOptions = {}): IncomingMessage {
  const headers: Record<string, string> = {
    host: options.host ?? '127.0.0.1:4310',
  }
  if (options.origin !== undefined) headers.origin = options.origin
  if (options.secFetchSite !== undefined) headers['sec-fetch-site'] = options.secFetchSite
  return {
    socket: { remoteAddress: options.remoteAddress ?? '127.0.0.1' },
    headers,
  } as IncomingMessage
}

describe('Prisma request authority', () => {
  it('accepts loopback reads on the Host origin', () => {
    expect(requestAllowed(request(), 4310)).toBe(true)
    expect(requestAllowed(request({ remoteAddress: '::ffff:127.0.0.1' }), 4310)).toBe(true)
    expect(requestAllowed(request({ host: 'localhost:4310' }), 4310)).toBe(true)
    expect(requestAllowed(request({ host: '[::1]:4310', remoteAddress: '::1' }), 4310)).toBe(true)
  })

  it('rejects non-loopback peers, other ports and cross-site reads', () => {
    expect(requestAllowed(request({ remoteAddress: '10.0.0.8' }), 4310)).toBe(false)
    expect(requestAllowed(request({ remoteAddress: '::ffff:10.0.0.8' }), 4310)).toBe(false)
    expect(requestAllowed(request({ host: 'example.test:4310' }), 4310)).toBe(false)
    expect(requestAllowed(request({ host: '127.0.0.1:4311' }), 4310)).toBe(false)
    expect(requestAllowed(request({ secFetchSite: 'cross-site' }), 4310)).toBe(false)
    expect(requestAllowed(request(), undefined)).toBe(false)
  })

  it('requires a matching same-origin Origin for mutations', () => {
    expect(mutationAllowed(request({ origin: 'http://127.0.0.1:4310' }), 4310)).toBe(true)
    expect(mutationAllowed(request({
      host: 'localhost:4310',
      origin: 'http://localhost:4310',
      remoteAddress: '::ffff:127.0.0.1',
    }), 4310)).toBe(true)
    expect(mutationAllowed(request({
      host: '[::1]:4310',
      origin: 'http://[::1]:4310',
      remoteAddress: '::1',
    }), 4310)).toBe(true)
    expect(mutationAllowed(request(), 4310)).toBe(false)
    expect(mutationAllowed(request({ origin: 'http://localhost:4310' }), 4310)).toBe(false)
    expect(mutationAllowed(request({ origin: 'http://127.0.0.1:4311' }), 4310)).toBe(false)
    expect(mutationAllowed(request({
      host: 'localhost:4310',
      origin: 'http://127.0.0.1:4310',
    }), 4310)).toBe(false)
    expect(mutationAllowed(request({
      origin: 'http://127.0.0.1:4310',
      secFetchSite: 'cross-site',
    }), 4310)).toBe(false)
  })
})
