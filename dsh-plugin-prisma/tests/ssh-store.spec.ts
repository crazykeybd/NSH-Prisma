import { describe, expect, it } from 'vitest'
import {
  readSshProfiles,
  SshProfileStore,
  SSH_PROFILE_RECORD,
  type SshCredentialRecord,
  type SshCredentialStore,
} from '../src/host/ssh-store.js'

class MemoryCredentials implements SshCredentialStore {
  record: SshCredentialRecord | undefined
  writes = 0

  async readRecord(key: string): Promise<SshCredentialRecord | undefined> {
    expect(key).toBe(SSH_PROFILE_RECORD)
    return this.record
  }

  async modifyRecord(
    key: string,
    mutate: (current: SshCredentialRecord | undefined) => Promise<SshCredentialRecord | undefined>,
  ): Promise<SshCredentialRecord | undefined> {
    expect(key).toBe(SSH_PROFILE_RECORD)
    const next = await mutate(this.record)
    if (next !== undefined) {
      this.record = next
      this.writes += 1
    }
    return next
  }
}

function profile(host: string, password = 'ssh-secret') {
  return {
    ssh: {
      host,
      port: 22,
      username: 'tester',
      password,
      remotePort: 18_080,
      localPort: 0,
      autoReconnect: true,
    },
    username: 'prisma-user',
    password: 'prisma-secret',
    projectId: 'project-1',
    projectName: 'Project One',
  }
}

describe('SshProfileStore', () => {
  it('round-trips every field through the credential record', async () => {
    const credentials = new MemoryCredentials()
    const store = new SshProfileStore(() => credentials)

    expect(await store.save('c:\\work\\a', profile('192.168.41.128'))).toBe(true)

    const loaded = await store.load()
    expect(loaded.get('c:\\work\\a')).toMatchObject({
      ssh: {
        host: '192.168.41.128',
        port: 22,
        username: 'tester',
        password: 'ssh-secret',
        remotePort: 18_080,
        localPort: 0,
        autoReconnect: true,
      },
      username: 'prisma-user',
      password: 'prisma-secret',
      projectId: 'project-1',
      projectName: 'Project One',
    })
  })

  it('keeps one profile per workspace', async () => {
    const credentials = new MemoryCredentials()
    const store = new SshProfileStore(() => credentials)

    await store.save('a', profile('server-a'))
    await store.save('b', profile('server-b'))

    const loaded = await store.load()
    expect([...loaded.keys()]).toEqual(['a', 'b'])
    expect(loaded.get('a')?.ssh.host).toBe('server-a')
    expect(loaded.get('b')?.ssh.host).toBe('server-b')
  })

  it('replaces an existing profile without dropping its neighbours', async () => {
    const credentials = new MemoryCredentials()
    const store = new SshProfileStore(() => credentials)

    await store.save('a', profile('old'))
    await store.save('b', profile('other'))
    await store.save('a', profile('new'))

    const loaded = await store.load()
    expect(loaded.get('a')?.ssh.host).toBe('new')
    expect(loaded.get('b')?.ssh.host).toBe('other')
  })

  it('removes exactly one profile', async () => {
    const credentials = new MemoryCredentials()
    const store = new SshProfileStore(() => credentials)
    await store.save('a', profile('server-a'))
    await store.save('b', profile('server-b'))

    expect(await store.remove('a')).toBe(true)
    const loaded = await store.load()
    expect(loaded.has('a')).toBe(false)
    expect(loaded.get('b')?.ssh.host).toBe('server-b')
  })

  it('ignores a damaged document instead of failing the runtime', async () => {
    expect(readSshProfiles(undefined).size).toBe(0)
    expect(readSshProfiles({ version: 2, profiles: {} }).size).toBe(0)
    expect(readSshProfiles({ version: 1, profiles: { a: { ssh: {} } } }).size).toBe(0)
    expect(readSshProfiles({
      version: 1,
      profiles: {
        good: profile('server'),
        bad: { ssh: { host: 'server' } },
      },
    }).size).toBe(1)
  })

  it('reports unavailable storage without throwing', async () => {
    const warnings: string[] = []
    const store = new SshProfileStore(() => undefined, message => { warnings.push(message) })

    expect((await store.load()).size).toBe(0)
    expect(await store.save('a', profile('server'))).toBe(false)
    expect(await store.remove('a')).toBe(false)
    expect(warnings).toHaveLength(3)
  })
})
