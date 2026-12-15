import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEEPSEEK_HARNESS_ID,
  DSH_DESKTOP_ID,
  createGitHubRequest,
  detectUpstreamUpdates,
  formatEvidence,
  formatPullRequestBody,
  pullRequestTitle,
  selectLatestRelease,
  updateFingerprint,
} from './check-upstream-updates.mjs'

const sha = character => character.repeat(40)
const harnessRepository = 'https://github.com/deepseek-ai/deepseek-harness.git'
const desktopRepository = 'https://github.com/anywhere-labs/dsh-desktop.git'

function upstream(overrides = {}) {
  return {
    repository: harnessRepository,
    activeChannel: 'next',
    channels: {
      next: {
        commit: sha('3'),
        sourceVersion: '0.3.0-rc.2',
      },
    },
    dshDesktop: {
      repository: desktopRepository,
      branch: 'master',
      channels: {
        next: {
          release: 'v2.0.28-next',
          releaseCommit: sha('9'),
          sourceCommit: sha('5'),
        },
      },
    },
    ...overrides,
  }
}

function releases(overrides = {}) {
  return [
    {
      tag_name: 'dsh-v0.3.0-rc.3',
      draft: false,
      published_at: '2026-12-15T08:00:00Z',
      html_url: 'https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.3',
    },
    {
      tag_name: 'dsh-v0.3.0-rc.2',
      draft: false,
      published_at: '2026-12-14T08:00:00Z',
      html_url: 'https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.2',
    },
    {
      tag_name: 'dsh-v0.3.0-rc.4',
      draft: true,
      published_at: '2026-12-16T08:00:00Z',
    },
    ...(overrides.extra ?? []),
  ]
}

function desktopReleases(overrides = {}) {
  return [
    {
      tag_name: 'v2.0.29-next',
      draft: false,
      published_at: '2026-12-15T18:00:00Z',
      html_url: 'https://github.com/anywhere-labs/dsh-desktop/releases/tag/v2.0.29-next',
    },
    {
      tag_name: 'v2.0.28-next',
      draft: false,
      published_at: '2026-12-14T18:00:00Z',
      html_url: 'https://github.com/anywhere-labs/dsh-desktop/releases/tag/v2.0.28-next',
    },
    {
      tag_name: 'v2.0.26-beta.3',
      draft: false,
      published_at: '2026-12-16T18:00:00Z',
      html_url: 'https://github.com/anywhere-labs/dsh-desktop/releases/tag/v2.0.26-beta.3',
    },
    {
      tag_name: 'v2.0.30-next',
      draft: true,
      published_at: '2026-12-17T18:00:00Z',
    },
    ...(overrides.extra ?? []),
  ]
}

function fakeRequest(map) {
  const calls = []
  return {
    calls,
    requestJson: async (path) => {
      calls.push(path)
      if (!(path in map)) throw new Error(`unexpected request ${path}`)
      return structuredClone(map[path])
    },
  }
}

function updateMap({ harnessCommit = sha('a'), desktopCommit = sha('b'), desktopHead = sha('c') } = {}) {
  return {
    'repos/deepseek-ai/deepseek-harness/releases?per_page=100': releases(),
    'repos/deepseek-ai/deepseek-harness/commits/dsh-v0.3.0-rc.3': { sha: harnessCommit },
    'repos/anywhere-labs/dsh-desktop/releases?per_page=100': desktopReleases(),
    'repos/anywhere-labs/dsh-desktop/commits/v2.0.29-next': { sha: desktopCommit },
    'repos/anywhere-labs/dsh-desktop/commits/master': { sha: desktopHead },
  }
}

test('selects the newest published matching release and ignores drafts', () => {
  const latest = selectLatestRelease(releases(), /^dsh-v/u)
  assert.equal(latest.tag_name, 'dsh-v0.3.0-rc.3')
  assert.equal(selectLatestRelease(desktopReleases(), /^v.+?-next$/u).tag_name, 'v2.0.29-next')
})

test('detects updates from both upstream repositories', async () => {
  const { requestJson, calls } = fakeRequest(updateMap())
  const result = await detectUpstreamUpdates({
    upstream: upstream(),
    requestJson,
    now: new Date('2026-12-15T00:17:00Z'),
  })

  assert.equal(result.hasUpdates, true)
  assert.equal(result.checkedAt, '2026-12-15T00:17:00.000Z')
  assert.deepEqual(result.updates.map(update => [update.id, update.channel]), [
    [DEEPSEEK_HARNESS_ID, 'next'],
    [DSH_DESKTOP_ID, 'next'],
  ])
  assert.equal(result.updates[0].current.version, '0.3.0-rc.2')
  assert.equal(result.updates[0].latest.version, '0.3.0-rc.3')
  assert.equal(result.updates[0].latest.commit, sha('a'))
  assert.equal(result.updates[0].compareUrl, `${harnessRepository.replace(/\.git$/u, '')}/compare/${sha('3')}...${sha('a')}`)
  assert.equal(result.updates[1].current.release, 'v2.0.28-next')
  assert.equal(result.updates[1].latest.release, 'v2.0.29-next')
  assert.equal(result.updates[1].latest.releaseCommit, sha('b'))
  assert.equal(result.updates[1].latest.headCommit, sha('c'))
  assert.equal(result.updates[1].compareUrl, `${desktopRepository.replace(/\.git$/u, '')}/compare/${sha('5')}...${sha('c')}`)
  assert.match(result.fingerprint, /^[0-9a-f]{10}$/u)
  assert.equal(result.fingerprint, updateFingerprint(result.updates))
  assert.equal(calls.length, 5)
  for (const path of [
    'repos/deepseek-ai/deepseek-harness/releases?per_page=100',
    'repos/deepseek-ai/deepseek-harness/commits/dsh-v0.3.0-rc.3',
    'repos/anywhere-labs/dsh-desktop/releases?per_page=100',
    'repos/anywhere-labs/dsh-desktop/commits/master',
    'repos/anywhere-labs/dsh-desktop/commits/v2.0.29-next',
  ]) {
    assert.equal(calls.includes(path), true, `missing request ${path}`)
  }
})

test('reports no updates when both channels match the recorded baselines', async () => {
  const { requestJson } = fakeRequest({
    'repos/deepseek-ai/deepseek-harness/releases?per_page=100': releases().filter(release => release.tag_name !== 'dsh-v0.3.0-rc.3'),
    'repos/deepseek-ai/deepseek-harness/commits/dsh-v0.3.0-rc.2': { sha: sha('3') },
    'repos/anywhere-labs/dsh-desktop/releases?per_page=100': desktopReleases().filter(release => release.tag_name !== 'v2.0.29-next'),
    'repos/anywhere-labs/dsh-desktop/commits/v2.0.28-next': { sha: sha('9') },
    'repos/anywhere-labs/dsh-desktop/commits/master': { sha: sha('5') },
  })
  const result = await detectUpstreamUpdates({ upstream: upstream(), requestJson })

  assert.equal(result.hasUpdates, false)
  assert.deepEqual(result.updates, [])
  assert.equal(result.fingerprint, null)
  assert.equal(result.results.length, 2)
  assert.equal(result.results.every(update => !update.update), true)
})

test('detects a release tag moved to a different commit', async () => {
  const { requestJson } = fakeRequest({
    'repos/deepseek-ai/deepseek-harness/releases?per_page=100': releases().filter(release => release.tag_name !== 'dsh-v0.3.0-rc.3'),
    'repos/deepseek-ai/deepseek-harness/commits/dsh-v0.3.0-rc.2': { sha: sha('4') },
    'repos/anywhere-labs/dsh-desktop/releases?per_page=100': desktopReleases().filter(release => release.tag_name !== 'v2.0.29-next'),
    'repos/anywhere-labs/dsh-desktop/commits/v2.0.28-next': { sha: sha('8') },
    'repos/anywhere-labs/dsh-desktop/commits/master': { sha: sha('5') },
  })
  const result = await detectUpstreamUpdates({ upstream: upstream(), requestJson })

  assert.equal(result.hasUpdates, true)
  assert.equal(result.updates.length, 2)
  assert.equal(result.updates.every(update => update.latest.release === update.current.release), true)
})

test('detects DSH Desktop master commits between releases', async () => {
  const { requestJson } = fakeRequest({
    'repos/deepseek-ai/deepseek-harness/releases?per_page=100': releases().filter(release => release.tag_name !== 'dsh-v0.3.0-rc.3'),
    'repos/deepseek-ai/deepseek-harness/commits/dsh-v0.3.0-rc.2': { sha: sha('3') },
    'repos/anywhere-labs/dsh-desktop/releases?per_page=100': desktopReleases().filter(release => release.tag_name !== 'v2.0.29-next'),
    'repos/anywhere-labs/dsh-desktop/commits/v2.0.28-next': { sha: sha('9') },
    'repos/anywhere-labs/dsh-desktop/commits/master': { sha: sha('d') },
  })
  const result = await detectUpstreamUpdates({ upstream: upstream(), requestJson })

  assert.equal(result.hasUpdates, true)
  assert.equal(result.updates.length, 1)
  assert.equal(result.updates[0].id, DSH_DESKTOP_ID)
  assert.equal(result.updates[0].latest.release, 'v2.0.28-next')
  assert.equal(result.updates[0].latest.headCommit, sha('d'))
  assert.equal(result.updates[0].latest.releaseCommit, sha('9'))
  assert.equal(result.updates[0].compareUrl, `${desktopRepository.replace(/\.git$/u, '')}/compare/${sha('5')}...${sha('d')}`)
  assert.match(pullRequestTitle(result.updates), /DSH Desktop v2\.0\.28-next @ dddddddddddd/u)
})

test('fails closed when an upstream has no matching published release', async () => {
  const { requestJson } = fakeRequest({
    'repos/deepseek-ai/deepseek-harness/releases?per_page=100': [],
    'repos/anywhere-labs/dsh-desktop/releases?per_page=100': desktopReleases().filter(release => release.tag_name !== 'v2.0.29-next'),
    'repos/anywhere-labs/dsh-desktop/commits/master': { sha: sha('5') },
    'repos/anywhere-labs/dsh-desktop/commits/v2.0.28-next': { sha: sha('9') },
  })
  await assert.rejects(
    detectUpstreamUpdates({ upstream: upstream(), requestJson }),
    /no published dsh-v\* release found/u,
  )
})

test('includes markers, links, checklists, and the evidence path in PR content', () => {
  const updates = [
    {
      id: DEEPSEEK_HARNESS_ID,
      channel: 'next',
      current: { release: 'dsh-v0.3.0-rc.2', version: '0.3.0-rc.2', commit: sha('3') },
      latest: {
        release: 'dsh-v0.3.0-rc.3',
        version: '0.3.0-rc.3',
        commit: sha('a'),
        url: 'https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.3',
      },
      compareUrl: 'https://github.com/deepseek-ai/deepseek-harness/compare/333...aaa',
    },
    {
      id: DSH_DESKTOP_ID,
      channel: 'next',
      branch: 'master',
      current: {
        release: 'v2.0.28-next',
        version: '2.0.28-next',
        commit: sha('9'),
        releaseCommit: sha('9'),
        sourceCommit: sha('5'),
      },
      latest: {
        release: 'v2.0.29-next',
        version: '2.0.29-next',
        commit: sha('b'),
        releaseCommit: sha('b'),
        headCommit: sha('c'),
        url: 'https://github.com/anywhere-labs/dsh-desktop/releases/tag/v2.0.29-next',
        branchUrl: `https://github.com/anywhere-labs/dsh-desktop/commit/${sha('c')}`,
      },
      compareUrl: 'https://github.com/anywhere-labs/dsh-desktop/compare/555...ccc',
    },
  ]
  const fingerprint = updateFingerprint(updates)
  const evidence = formatEvidence({ checkedAt: '2026-12-15T00:17:00.000Z', updates, fingerprint })
  assert.match(evidence, /DeepSeek Harness/u)
  assert.match(evidence, /DSH Desktop/u)
  assert.match(evidence, /Imported source/u)
  assert.match(evidence, /DSH Desktop v2\.0\.29-next @ cccccccccccc/u)
  assert.match(evidence, /HEAD/u)
  assert.match(evidence, /同步记录/u)
  assert.match(evidence, /\[Compare changes\]/u)
  const body = formatPullRequestBody({
    checkedAt: '2026-12-15T00:17:00.000Z',
    updates,
    fingerprint,
    evidencePath: `docs/evidence/upstream-sync/${fingerprint}.md`,
  })
  assert.match(body, /<!-- nsh-upstream-sync -->/u)
  assert.match(body, new RegExp(`<!-- nsh-upstream-sync:${fingerprint} -->`, 'u'))
  assert.match(body, /docs\/evidence\/upstream-sync\//u)
  assert.match(body, /UPSTREAM_SYNC_TOKEN/u)
})

test('adds GitHub authorization and reports failed API requests', async () => {
  let seen
  const requestJson = createGitHubRequest({
    token: 'secret-token',
    fetchImpl: async (url, options) => {
      seen = { url, options }
      return {
        ok: false,
        status: 403,
        text: async () => 'rate limited',
      }
    },
  })
  await assert.rejects(requestJson('repos/example/project/releases'), /403.*rate limited/u)
  assert.equal(seen.options.headers.Authorization, 'Bearer secret-token')
})
