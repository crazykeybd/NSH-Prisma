import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DEEPSEEK_HARNESS_ID = 'deepseek-harness'
export const DSH_DESKTOP_ID = 'dsh-desktop'
export const DEEPSEEK_HARNESS_REPOSITORY = 'https://github.com/deepseek-ai/deepseek-harness.git'
export const DSH_DESKTOP_REPOSITORY = 'https://github.com/anywhere-labs/dsh-desktop.git'

const SHA_PATTERN = /^[0-9a-f]{40}$/u
const DSH_HARNESS_RELEASE_PATTERN = /^dsh-v[0-9A-Za-z][0-9A-Za-z.-]*$/u
const DSH_DESKTOP_RELEASE_PATTERNS = {
  next: /^v[0-9][0-9A-Za-z.-]*-next$/u,
  beta: /^v[0-9][0-9A-Za-z.-]*-beta(?:\.[0-9]+)?$/u,
}

const root = resolve(import.meta.dirname, '..')
const defaultOptions = {
  root,
  jsonOut: undefined,
  prBody: undefined,
  evidence: undefined,
  githubOutput: undefined,
}

function fail(message) {
  throw new Error(`check-upstream-updates: ${message}`)
}

function repositoryWebUrl(repository) {
  return String(repository).replace(/\.git$/u, '').replace(/\/$/u, '')
}

export function repositorySlug(repository) {
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)$/u.exec(repositoryWebUrl(repository))
  if (match === null) fail(`unsupported GitHub repository URL ${JSON.stringify(repository)}`)
  return `${match[1]}/${match[2]}`
}

export function selectLatestRelease(releases, tagPattern) {
  if (!Array.isArray(releases)) fail('GitHub releases response is not an array')
  const candidates = releases
    .filter(release => release !== null
      && typeof release === 'object'
      && release.draft !== true
      && typeof release.tag_name === 'string'
      && typeof release.published_at === 'string'
      && tagPattern.test(release.tag_name))
    .sort((left, right) => {
      const time = Date.parse(right.published_at) - Date.parse(left.published_at)
      return time !== 0 ? time : right.tag_name.localeCompare(left.tag_name)
    })
  return candidates[0]
}

export function createGitHubRequest({
  token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN,
  baseUrl = 'https://api.github.com',
  fetchImpl = fetch,
} = {}) {
  return async (path) => {
    const headers = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'nsh-upstream-sync',
      'X-GitHub-Api-Version': '2022-11-28',
    }
    if (token) headers.Authorization = `Bearer ${token}`
    const url = `${baseUrl.replace(/\/$/u, '')}/${path.replace(/^\//u, '')}`
    const response = await fetchImpl(url, { headers })
    if (!response.ok) {
      const body = typeof response.text === 'function' ? await response.text() : ''
      fail(`GitHub API returned ${String(response.status)} for ${path}${body ? `: ${body.slice(0, 300)}` : ''}`)
    }
    return response.json()
  }
}

function releaseUrl(repository, release) {
  return typeof release?.html_url === 'string'
    ? release.html_url
    : `${repositoryWebUrl(repository)}/releases/tag/${encodeURIComponent(release.tag_name)}`
}

function compareUrl(repository, base, head) {
  return `${repositoryWebUrl(repository)}/compare/${base}...${head}`
}

function requireCommit(value, description) {
  if (typeof value !== 'string' || !SHA_PATTERN.test(value)) {
    fail(`${description} must be a 40-character lowercase Git commit SHA`)
  }
  return value
}

function requireVersion(value, description) {
  if (typeof value !== 'string' || value.length === 0) fail(`${description} is missing`)
  return value
}

async function resolveReleaseCommit(requestJson, repository, release) {
  if (typeof release?.tag_name !== 'string') fail(`${repository} release is missing a tag name`)
  const slug = repositorySlug(repository)
  const commit = await requestJson(`repos/${slug}/commits/${encodeURIComponent(release.tag_name)}`)
  return requireCommit(commit?.sha, `${repository} tag ${release.tag_name} commit`)
}

async function checkDeepSeekHarness(upstream, requestJson) {
  const repository = upstream.repository ?? DEEPSEEK_HARNESS_REPOSITORY
  const slug = repositorySlug(repository)
  const activeChannel = requireVersion(upstream.activeChannel, 'activeChannel')
  const channel = upstream.channels?.[activeChannel]
  if (channel === undefined || channel === null) fail(`missing upstream channel ${activeChannel}`)
  const currentVersion = requireVersion(channel.sourceVersion, `${activeChannel} sourceVersion`)
  const currentCommit = requireCommit(channel.commit, `${activeChannel} commit`)
  const currentTag = currentVersion.startsWith('dsh-v') ? currentVersion : `dsh-v${currentVersion}`

  const releases = await requestJson(`repos/${slug}/releases?per_page=100`)
  const latestRelease = selectLatestRelease(releases, DSH_HARNESS_RELEASE_PATTERN)
  if (latestRelease === undefined) fail(`no published dsh-v* release found for ${slug}`)
  const latestCommit = await resolveReleaseCommit(requestJson, repository, latestRelease)
  const latestVersion = latestRelease.tag_name.slice('dsh-v'.length)

  const current = {
    release: currentTag,
    version: currentVersion,
    commit: currentCommit,
    url: `${repositoryWebUrl(repository)}/releases/tag/${encodeURIComponent(currentTag)}`,
    publishedAt: null,
  }
  const latest = {
    release: latestRelease.tag_name,
    version: latestVersion,
    commit: latestCommit,
    url: releaseUrl(repository, latestRelease),
    publishedAt: latestRelease.published_at,
  }
  return {
    id: DEEPSEEK_HARNESS_ID,
    repository,
    channel: activeChannel,
    update: current.version !== latest.version || current.commit !== latest.commit,
    current,
    latest,
    compareUrl: compareUrl(repository, current.commit, latest.commit),
  }
}

async function checkDshDesktop(upstream, requestJson) {
  const desktop = upstream.dshDesktop
  if (desktop === undefined || desktop === null || typeof desktop !== 'object') {
    fail('upstream.json is missing the dshDesktop baseline')
  }
  const repository = desktop.repository ?? DSH_DESKTOP_REPOSITORY
  const slug = repositorySlug(repository)
  const branch = requireVersion(desktop.branch, 'DSH Desktop tracked branch')
  if (desktop.channels === undefined || desktop.channels === null || typeof desktop.channels !== 'object') {
    fail('upstream.json dshDesktop.channels is missing')
  }
  const channels = Object.entries(desktop.channels)
  if (channels.length === 0) fail('upstream.json dshDesktop.channels is empty')

  const releases = await requestJson(`repos/${slug}/releases?per_page=100`)
  const branchCommit = await requestJson(`repos/${slug}/commits/${encodeURIComponent(branch)}`)
  const headCommit = requireCommit(branchCommit?.sha, `DSH Desktop ${branch} head commit`)
  const results = []
  for (const [channelName, baseline] of channels) {
    const releasePattern = DSH_DESKTOP_RELEASE_PATTERNS[channelName]
    if (releasePattern === undefined) fail(`unsupported DSH Desktop channel ${channelName}`)
    if (baseline === null || typeof baseline !== 'object') fail(`DSH Desktop ${channelName} baseline is missing`)
    const currentRelease = requireVersion(baseline.release, `DSH Desktop ${channelName} release`)
    const currentCommit = requireCommit(baseline.releaseCommit, `DSH Desktop ${channelName} releaseCommit`)
    const currentSourceCommit = baseline.sourceCommit === undefined
      ? currentCommit
      : requireCommit(baseline.sourceCommit, `DSH Desktop ${channelName} sourceCommit`)
    const latestRelease = selectLatestRelease(releases, releasePattern)
    if (latestRelease === undefined) {
      fail(`no published DSH Desktop ${channelName} release found for ${slug}`)
    }
    const latestCommit = await resolveReleaseCommit(requestJson, repository, latestRelease)
    const current = {
      release: currentRelease,
      version: currentRelease.replace(/^v/u, ''),
      commit: currentCommit,
      releaseCommit: currentCommit,
      sourceCommit: currentSourceCommit,
      url: `${repositoryWebUrl(repository)}/releases/tag/${encodeURIComponent(currentRelease)}`,
      publishedAt: null,
    }
    const latest = {
      release: latestRelease.tag_name,
      version: latestRelease.tag_name.replace(/^v/u, ''),
      commit: latestCommit,
      releaseCommit: latestCommit,
      headCommit,
      url: releaseUrl(repository, latestRelease),
      branchUrl: `${repositoryWebUrl(repository)}/commit/${headCommit}`,
      publishedAt: latestRelease.published_at,
    }
    results.push({
      id: DSH_DESKTOP_ID,
      repository,
      channel: channelName,
      branch,
      update: current.release !== latest.release
        || current.releaseCommit !== latest.releaseCommit
        || current.sourceCommit !== latest.headCommit,
      current,
      latest,
      compareUrl: compareUrl(repository, currentSourceCommit, headCommit),
    })
  }
  return results
}

export function updateFingerprint(updates) {
  const entries = [...updates]
    .map(update => `${update.id}:${update.channel}@${update.latest.release}:${update.latest.commit}:${update.latest.headCommit ?? ''}`)
    .sort()
  if (entries.length === 0) return null
  return createHash('sha256').update(entries.join('\n')).digest('hex').slice(0, 10)
}

export function detectUpstreamUpdates({ upstream, requestJson, now = new Date() }) {
  if (upstream === undefined || upstream === null || typeof upstream !== 'object') {
    fail('upstream.json is not an object')
  }
  return Promise.all([
    checkDeepSeekHarness(upstream, requestJson),
    checkDshDesktop(upstream, requestJson),
  ]).then(([harness, desktop]) => {
    const results = [harness, ...desktop]
    const updates = results.filter(result => result.update)
    const fingerprint = updateFingerprint(updates)
    const checkedAt = (now instanceof Date ? now : new Date(now)).toISOString()
    return {
      schemaVersion: 1,
      checkedAt,
      hasUpdates: updates.length > 0,
      fingerprint,
      updates,
      results,
    }
  })
}

function updateLabel(update) {
  if (update.id === DEEPSEEK_HARNESS_ID) return `DeepSeek Harness ${update.latest.version}`
  if (update.id === DSH_DESKTOP_ID) {
    const headSuffix = update.latest.headCommit !== undefined
      && update.latest.headCommit !== update.latest.releaseCommit
      ? ` @ ${update.latest.headCommit.slice(0, 12)}`
      : ''
    return `DSH Desktop ${update.latest.release}${headSuffix}`
  }
  return `${update.id} ${update.latest.release}`
}

function shortSha(sha) {
  return typeof sha === 'string' ? sha.slice(0, 12) : 'unknown'
}

export function pullRequestTitle(updates) {
  const names = updates.map(updateLabel)
  return `chore(upstream): sync ${names.join(' + ')}`
}

function currentReleaseSummary(update) {
  if (update.current.sourceCommit && update.current.sourceCommit !== update.current.commit) {
    return `\`${update.current.release}\` (source \`${shortSha(update.current.sourceCommit)}\`)`
  }
  return `\`${update.current.release}\` (\`${shortSha(update.current.commit)}\`)`
}

function latestReleaseSummary(update) {
  const headSuffix = update.latest.headCommit !== undefined
    && update.latest.headCommit !== update.latest.releaseCommit
    ? `, head \`${shortSha(update.latest.headCommit)}\``
    : ''
  return `[\`${update.latest.release}\`](${update.latest.url}) (\`${shortSha(update.latest.commit)}\`${headSuffix})`
}

function formatUpdateTable(updates) {
  const lines = [
    '| 上游 / Upstream | 通道 / Channel | 当前 / Current | 最新 / Latest | 对比 / Compare |',
    '| --- | --- | --- | --- | --- |',
  ]
  for (const update of updates) {
    lines.push(
      `| ${update.id} | \`${update.channel}\` | ${currentReleaseSummary(update)} | ${latestReleaseSummary(update)} | [compare](${update.compareUrl}) |`,
    )
  }
  return lines.join('\n')
}

function formatUpdateDetails(updates) {
  return updates.map((update) => {
    const lines = [
      `- **${updateLabel(update)}**`,
      `  - \`${update.current.release}\` (\`${update.current.releaseCommit ?? update.current.commit}\`) → \`${update.latest.release}\` (\`${update.latest.releaseCommit ?? update.latest.commit}\`)`,
    ]
    if (update.current.sourceCommit && update.current.sourceCommit !== update.current.releaseCommit) {
      lines.push(`  - 当前导入源码 / Imported source: \`${update.current.sourceCommit}\``)
    }
    if (update.latest.headCommit && update.latest.headCommit !== update.latest.releaseCommit) {
      const branchUrl = update.latest.branchUrl ?? `${repositoryWebUrl(update.repository)}/commit/${update.latest.headCommit}`
      lines.push(`  - 上游 \`${update.branch ?? 'master'}\` HEAD: [\`${update.latest.headCommit}\`](${branchUrl})`)
    }
    lines.push(`  - [Release notes](${update.latest.url}) · [Compare changes](${update.compareUrl})`)
    return lines.join('\n')
  }).join('\n')
}

function formatChecklist(updates) {
  const harnessUpdates = updates.filter(update => update.id === DEEPSEEK_HARNESS_ID)
  const desktopUpdates = updates.filter(update => update.id === DSH_DESKTOP_ID)
  const items = [
    '- [ ] 按 `AGENTS.md` 完成实际同步；仅包含本证据文件的草稿 PR 尚未完成上游同步。',
  ]
  if (harnessUpdates.length > 0) {
    const channels = [...new Set(harnessUpdates.map(update => update.channel))]
      .map(channel => `\`channels.${channel}\``)
      .join(', ')
    items.push(`- [ ] DeepSeek Harness：更新 \`deepseek-harness/\` 子模块、\`upstream.json\` 的 ${channels}、\`vendor/dsh-runtime/\`、版本化兼容补丁、工作区依赖和 \`yarn.lock\`；同步 \`dsh-desktop-next/upstream-reference.json\` 中受影响的引用文件与摘要。`)
  }
  if (desktopUpdates.length > 0) {
    const channels = [...new Set(desktopUpdates.map(update => update.channel))]
      .map(channel => `\`dshDesktop.channels.${channel}\``)
      .join(', ')
    items.push(`- [ ] DSH Desktop：先移植到 \`dsh-plugin-desktop-beta/\`，再同步到 \`dsh-desktop-next/\`，保留 NSH 功能、Prisma 集成、品牌和声明的 variant 差异，不得覆盖 NSH 定制。同步后更新 \`upstream.json\` 的 ${channels} 基线（\`release\`、\`releaseCommit\`、\`sourceCommit\`；仅上游提交前进时也要更新 \`sourceCommit\`）。`)
  }
  items.push(
    '- [ ] 在同步记录中写明采用的变更、未采用的上游变更及原因。',
    '- [ ] 运行实际执行过的验证（至少包含 `corepack yarn check:desktop-variants`、`corepack yarn typecheck` 以及受影响包的检查）。',
  )
  return items.join('\n')
}

export function formatEvidence({ checkedAt, updates, fingerprint }) {
  return [
    `# Upstream sync ${fingerprint}`,
    '',
    `检测时间 / Detected at: \`${checkedAt}\``,
    '',
    '## 检测到的更新 / Detected updates',
    '',
    formatUpdateTable(updates),
    '',
    formatUpdateDetails(updates),
    '',
    '## 同步清单 / Sync checklist',
    '',
    formatChecklist(updates),
    '',
    '## 同步记录 / Sync record',
    '',
    '- 采用的变更 / Adopted changes:',
    '- 未采用的上游变更及原因 / Intentionally not adopted:',
    '- 验证 / Verification:',
    '',
  ].join('\n')
}

export function formatPullRequestBody({ checkedAt, updates, fingerprint, evidencePath }) {
  return [
    '<!-- nsh-upstream-sync -->',
    `<!-- nsh-upstream-sync:${fingerprint} -->`,
    '',
    '此 PR 由 `.github/workflows/upstream-sync.yml` 自动创建为草稿。检测到上游发布新版本，请在当前分支完成实际同步，更新上游基线与证据记录后再标记为可合并。',
    '',
    formatEvidence({ checkedAt, updates, fingerprint }),
    `同步证据文件：[${evidencePath}](${evidencePath})`,
    '',
    '> 若本 PR 使用默认 `GITHUB_TOKEN` 创建，GitHub 不会自动触发 `pull_request` 工作流；请配置具有 `contents: write`、`pull-requests: write` 权限的 `UPSTREAM_SYNC_TOKEN`，或在分支上推送提交以触发 CI。',
    '',
  ].join('\n')
}

export function formatSummary(result) {
  const lines = [`Upstream check ${result.checkedAt}`]
  for (const item of result.results) {
    if (item.update) {
      const currentCommit = item.current.sourceCommit ?? item.current.commit
      const latestCommit = item.latest.headCommit ?? item.latest.commit
      lines.push(`- ${item.id} (${item.channel}): UPDATE ${item.current.release} -> ${item.latest.release} (${shortSha(currentCommit)} -> ${shortSha(latestCommit)})`)
    } else {
      lines.push(`- ${item.id} (${item.channel}): up to date at ${item.latest.release} (${shortSha(item.latest.commit)})`)
    }
  }
  if (!result.hasUpdates) lines.push('No upstream updates detected.')
  return lines.join('\n')
}

function parseArgs(argv) {
  const options = { ...defaultOptions }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      options.help = true
      continue
    }
    if (!['--root', '--json-out', '--pr-body', '--evidence', '--github-output'].includes(arg)) {
      fail(`unknown argument ${JSON.stringify(arg)}`)
    }
    const value = argv[index + 1]
    if (value === undefined) fail(`${arg} requires a path`)
    index += 1
    if (arg === '--root') options.root = resolve(value)
    else if (arg === '--json-out') options.jsonOut = resolve(value)
    else if (arg === '--pr-body') options.prBody = resolve(value)
    else if (arg === '--evidence') options.evidence = resolve(value)
    else if (arg === '--github-output') options.githubOutput = resolve(value)
  }
  return options
}

function writeText(path, content) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, 'utf8')
}

function appendGitHubOutput(path, values) {
  const lines = Object.entries(values).map(([key, value]) => `${key}=${String(value).replace(/\r?\n/gu, ' ')}`)
  mkdirSync(dirname(path), { recursive: true })
  appendFileSync(path, `${lines.join('\n')}\n`, 'utf8')
}

const usage = `Usage: node scripts/check-upstream-updates.mjs [options]

Checks the latest published DeepSeek Harness and DSH Desktop releases against
upstream.json.

Options:
  --root <path>           Repository root (default: ${root})
  --json-out <path>       Write the detection result as JSON
  --pr-body <path>        Write the pull request body when updates are found
  --evidence <path>       Write the sync evidence document when updates are found
  --github-output <path>  Append GitHub Actions step outputs
  -h, --help              Show this help
`

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    process.stdout.write(usage)
    return
  }
  const upstreamPath = resolve(options.root, 'upstream.json')
  const upstream = JSON.parse(readFileSync(upstreamPath, 'utf8'))
  const requestJson = createGitHubRequest()
  const result = await detectUpstreamUpdates({ upstream, requestJson })
  const fingerprint = result.fingerprint
  const evidencePath = fingerprint ? `docs/evidence/upstream-sync/${fingerprint}.md` : ''
  const branch = fingerprint ? `automation/upstream-sync-${fingerprint}` : ''
  const prTitle = result.hasUpdates ? pullRequestTitle(result.updates) : ''
  const json = {
    ...result,
    evidencePath: evidencePath || null,
    branch: branch || null,
    prTitle: prTitle || null,
  }

  if (options.jsonOut) writeText(options.jsonOut, `${JSON.stringify(json, null, 2)}\n`)
  if (result.hasUpdates) {
    if (options.evidence) writeText(options.evidence, formatEvidence(result))
    if (options.prBody) {
      writeText(options.prBody, formatPullRequestBody({
        ...result,
        evidencePath,
      }))
    }
  }
  if (options.githubOutput) {
    appendGitHubOutput(options.githubOutput, {
      has_updates: String(result.hasUpdates),
      update_count: String(result.updates.length),
      fingerprint,
      branch,
      evidence_path: evidencePath,
      pr_title: prTitle,
    })
  }
  process.stdout.write(`${formatSummary(result)}\n`)
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}
