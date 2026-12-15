/** Same-origin calls into the Prisma integration's Host routes. */

import type {
  PrismaErrorResponse,
  PrismaRuntimeResponse,
  PrismaRuntimeState,
  PrismaSshConnectRequest,
  PrismaSshSettings,
} from '../api-types.js'

const BASE = '/api/desktop-next/prisma'

function withWorkspace(path: string, workspace: string | undefined): string {
  const value = workspace?.trim()
  return value === undefined || value === ''
    ? path
    : `${path}?workspace=${encodeURIComponent(value)}`
}

async function read<T>(response: Response): Promise<T> {
  const text = await response.text()
  let value: unknown = {}
  try {
    value = text.trim() === '' ? {} : JSON.parse(text)
  } catch {
    throw new Error(`Prisma integration returned a non-JSON response (${String(response.status)}).`)
  }
  if (!response.ok) {
    const failure = value as Partial<PrismaErrorResponse>
    throw new Error(typeof failure.error === 'string' ? failure.error : `Request failed (${String(response.status)}).`)
  }
  return value as T
}

export async function readPrismaRuntime(workspace?: string, signal?: AbortSignal): Promise<PrismaRuntimeState> {
  return await read<PrismaRuntimeState>(await fetch(withWorkspace(`${BASE}/state`, workspace), {
    cache: 'no-store',
    ...(signal === undefined ? {} : { signal }),
  }))
}

export async function startPrismaRuntime(workspace?: string): Promise<PrismaRuntimeState> {
  const response = await fetch(withWorkspace(`${BASE}/start`, workspace), {
    method: 'POST',
    body: '{}',
    headers: { 'content-type': 'application/json' },
  })
  return (await read<PrismaRuntimeResponse>(response)).state
}

export async function stopPrismaRuntime(workspace?: string): Promise<PrismaRuntimeState> {
  return (await read<PrismaRuntimeResponse>(await fetch(withWorkspace(`${BASE}/stop`, workspace), {
    method: 'POST',
    body: '{}',
    headers: { 'content-type': 'application/json' },
  }))).state
}

export async function readPrismaSsh(workspace?: string, signal?: AbortSignal): Promise<PrismaSshSettings> {
  return await read<PrismaSshSettings>(await fetch(withWorkspace(`${BASE}/ssh`, workspace), {
    cache: 'no-store',
    ...(signal === undefined ? {} : { signal }),
  }))
}

export async function connectPrismaSsh(
  workspace: string | undefined,
  request: PrismaSshConnectRequest,
): Promise<PrismaRuntimeState> {
  return (await read<PrismaRuntimeResponse>(await fetch(withWorkspace(`${BASE}/ssh`, workspace), {
    method: 'POST',
    body: JSON.stringify(request),
    headers: { 'content-type': 'application/json' },
  }))).state
}

export async function disconnectPrismaSsh(workspace?: string): Promise<PrismaRuntimeState> {
  return (await read<PrismaRuntimeResponse>(await fetch(withWorkspace(`${BASE}/ssh/disconnect`, workspace), {
    method: 'POST',
    body: '{}',
    headers: { 'content-type': 'application/json' },
  }))).state
}

export async function forgetPrismaSsh(workspace?: string): Promise<PrismaRuntimeState> {
  return (await read<PrismaRuntimeResponse>(await fetch(withWorkspace(`${BASE}/ssh/forget`, workspace), {
    method: 'POST',
    body: '{}',
    headers: { 'content-type': 'application/json' },
  }))).state
}
