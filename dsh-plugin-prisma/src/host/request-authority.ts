/** Only loopback peers on the Host's own origin may drive the local Prisma process. */

import type { IncomingMessage } from 'node:http'
import { BlockList, isIP } from 'node:net'

const loopbackAddresses = new BlockList()
loopbackAddresses.addSubnet('127.0.0.0', 8, 'ipv4')
loopbackAddresses.addSubnet('::1', 128, 'ipv6')
loopbackAddresses.addSubnet('::ffff:127.0.0.0', 104, 'ipv6')

const loopbackHostnames = new Set(['127.0.0.1', 'localhost', '::1'])

export interface PrismaRequestContext {
  readonly remoteAddress: string | undefined
  readonly origin: string | undefined
  readonly host: string | undefined
  readonly secFetchSite?: string | undefined
  readonly expectedPort: number
}

/** Windows and Node may report IPv4 peers in their IPv4-mapped IPv6 form. */
function normalizePeerAddress(value: string): string {
  const address = value.replace(/^\[|\]$/gu, '').split('%', 1)[0]!
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/iu.exec(address)
  return mapped?.[1] ?? address
}

/** One spelling for every loopback hostname a Host header may carry. */
function canonicalHostname(hostname: string): string | undefined {
  const value = hostname.toLowerCase()
  const normalized = value === '[::1]' ? '::1' : value
  return loopbackHostnames.has(normalized) ? normalized : undefined
}

function authority(context: PrismaRequestContext): URL | undefined {
  if (context.remoteAddress === undefined || context.host === undefined) return undefined
  const address = normalizePeerAddress(context.remoteAddress)
  const family = isIP(address)
  if (family === 0 || !loopbackAddresses.check(address, family === 4 ? 'ipv4' : 'ipv6')) return undefined
  let parsed: URL
  try {
    parsed = new URL(`http://${context.host}`)
  } catch {
    return undefined
  }
  if (
    parsed.protocol !== 'http:'
    || Number(parsed.port || '80') !== context.expectedPort
    || canonicalHostname(parsed.hostname) === undefined
    || context.secFetchSite === 'cross-site'
  ) return undefined
  return parsed
}

function contextOf(req: IncomingMessage, expectedPort: number): PrismaRequestContext {
  const secFetchSite = req.headers['sec-fetch-site']
  return {
    remoteAddress: req.socket.remoteAddress,
    origin: req.headers.origin,
    host: req.headers.host,
    ...(typeof secFetchSite === 'string' ? { secFetchSite } : {}),
    expectedPort,
  }
}

/** A same-origin read from this machine. */
export function requestAllowed(req: IncomingMessage, expectedPort: number | undefined): boolean {
  return expectedPort !== undefined && authority(contextOf(req, expectedPort)) !== undefined
}

/** A same-origin mutation from this machine: loopback Host plus a matching Origin. */
export function mutationAllowed(req: IncomingMessage, expectedPort: number | undefined): boolean {
  if (expectedPort === undefined) return false
  const context = contextOf(req, expectedPort)
  const parsed = authority(context)
  if (parsed === undefined || context.origin === undefined) return false
  try {
    const origin = new URL(context.origin)
    return origin.protocol === 'http:'
      && origin.username === ''
      && origin.password === ''
      && Number(origin.port || '80') === Number(parsed.port || '80')
      && canonicalHostname(origin.hostname) === canonicalHostname(parsed.hostname)
      && origin.pathname === '/'
      && origin.search === ''
      && origin.hash === ''
  } catch {
    return false
  }
}
