import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({ sessions: [] as Array<{
  emit: (event: string, ...args: unknown[]) => boolean
}> }))

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  class FakeSession extends EventEmitter {
    setPermissionRequestHandler = vi.fn()
    setPermissionCheckHandler = vi.fn()
    setDevicePermissionHandler = vi.fn()
    setDisplayMediaRequestHandler = vi.fn()
    webRequest = { onBeforeRequest: vi.fn() }
  }
  return {
    app: { getPath: vi.fn(() => 'downloads') },
    session: {
      fromPartition: vi.fn(() => {
        const created = new FakeSession()
        fixture.sessions.push(created)
        return created
      }),
    },
  }
})

import { DesktopBrowserGuests } from '../src/browser-guests.ts'

describe('sidebar guest downloads', () => {
  it('lets the user choose a save path instead of silently blocking the download', () => {
    const guests = new DesktopBrowserGuests(() => [])
    guests.acquire({} as never, '/workspace/one')
    const session = fixture.sessions[0]!
    const item = {
      getFilename: () => '../../报告.zip',
      setSaveDialogOptions: vi.fn(),
    }
    const event = { preventDefault: vi.fn() }

    session.emit('will-download', event, item)

    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(item.setSaveDialogOptions).toHaveBeenCalledWith({
      title: '保存下载文件',
      defaultPath: join('downloads', '报告.zip'),
    })
  })
})
